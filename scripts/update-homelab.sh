#!/usr/bin/env bash
set -Eeuo pipefail
trap 'echo "Update interrupted. Check services, images and the database before resuming; do not roll back images without verifying the migration." >&2' ERR

for command in curl jq docker flock sha256sum tar; do
  command -v "$command" >/dev/null || { echo "Missing command: $command" >&2; exit 1; }
done
assume_yes=false
tag=
while [[ $# -gt 0 ]]; do
  case "$1" in
    -y|--yes) assume_yes=true ;;
    -h|--help) echo 'Usage: ./update-homelab.sh [-y] [vX.Y.Z]'; exit 0 ;;
    *)
      [[ -z $tag && $1 =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || { echo 'Usage: ./update-homelab.sh [-y] [vX.Y.Z]' >&2; exit 1; }
      tag=$1
      ;;
  esac
  shift
done
root=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
cd "$root"
[[ -f .env && -f .env.ops ]] || { echo 'Configure .env and .env.ops in the installation directory.' >&2; exit 1; }
mkdir -p .marvin
exec 9>.marvin/update.lock
flock -n 9 || { echo 'Another update is already running.' >&2; exit 1; }
repo=gdsantana/marvin-project
release_url="https://api.github.com/repos/$repo/releases/latest"
if [[ -n $tag ]]; then release_url="https://api.github.com/repos/$repo/releases/tags/$tag"; fi
release=$(curl --fail --silent --show-error --location "$release_url")
resolved_tag=$(jq -er 'select(.draft == false and .prerelease == false) | .tag_name | select(type == "string")' <<< "$release")
[[ $resolved_tag =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ && ( -z $tag || $tag == "$resolved_tag" ) ]] || { echo 'Select a published stable release tagged vX.Y.Z.' >&2; exit 1; }
tag=$resolved_tag
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
curl --fail --silent --show-error --location --output "$work/marvin-deploy.tar.gz" "https://github.com/$repo/releases/download/$tag/marvin-deploy.tar.gz"
tar -xzf "$work/marvin-deploy.tar.gz" -C "$work" compose.yml
[[ -f $work/compose.yml && ! -L $work/compose.yml ]] || { echo 'Compose file missing or invalid.' >&2; exit 1; }
mkdir -p ".marvin/releases/$tag"
cp "$work/compose.yml" ".marvin/releases/$tag/compose.yml"
export MARVIN_VERSION=$tag
compose=(docker compose --project-directory "$root" --env-file "$root/.env" --env-file "$root/.env.ops" -f "$root/.marvin/releases/$tag/compose.yml")
"${compose[@]}" config --quiet
"${compose[@]}" pull web mcp
"${compose[@]}" exec -T db sh -c 'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >/dev/null
printf 'Target: %s\n' "$tag"
if [[ -f .marvin/deployed-version ]]; then printf 'Last completed version: %s\n' "$(cat .marvin/deployed-version)"; fi
if [[ $assume_yes == true ]]; then
  printf 'Confirmation skipped (-y).\n'
else
  while true; do
    printf 'Review the release and block access through the proxy and Hermes. Continue? [y/N] '
    if ! read -r answer; then echo 'Update cancelled.'; exit 1; fi
    case "$answer" in
      y|Y) break ;;
      n|N|'') echo 'Update cancelled.'; exit 1 ;;
      *) echo 'Answer y to continue or n to cancel.' >&2 ;;
    esac
  done
fi
"${compose[@]}" stop mcp web

backup_dir=${MARVIN_BACKUP_DIR:-/srv/backups/marvin}
umask 077
mkdir -p "$backup_dir"
backup=$(mktemp "$backup_dir/marvin-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX.dump.partial")
final=${backup%.partial}
echo "Creating backup at $final"
"${compose[@]}" exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$backup"
test -s "$backup"
"${compose[@]}" exec -T db pg_restore --list < "$backup" > /dev/null
mv "$backup" "$final"
sha256sum "$final" > "$final.sha256"

"${compose[@]}" run --rm --no-deps migrate
"${compose[@]}" up -d --no-deps --wait web
"${compose[@]}" up -d --no-deps --wait mcp
"${compose[@]}" ps
printf '%s\n' "$tag" > .marvin/deployed-version
printf 'Update completed. Backup: %s\nVerify login, read access and MCP before restoring access.\n' "$final"
