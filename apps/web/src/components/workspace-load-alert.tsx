import { CircleAlertIcon, LockKeyholeIcon, RefreshCwIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export type LoadError = "forbidden" | "failed" | null;

type Resource = {
  label: string;
  error: LoadError;
  stale: boolean;
};

const list = new Intl.ListFormat("pt-BR");

export function WorkspaceLoadAlert({ resources, onRetry }: { resources: Resource[]; onRetry: () => void }) {
  const failed = resources.filter(item => item.error === "failed");
  const denied = resources.filter(item => item.error === "forbidden");
  if (!failed.length && !denied.length) return null;

  const stale = failed.some(item => item.stale);
  const subject = failed.length === resources.length && failed.length > 1 ? "os dados" : list.format(failed.map(item => item.label));
  const Icon = failed.length ? CircleAlertIcon : LockKeyholeIcon;

  return <Alert className="mb-5 flex flex-col gap-3 rounded-xl border-destructive/25 bg-destructive/5 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-5">
    <div className="flex min-w-0 items-start gap-3">
      <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-destructive" />
      <div className="grid gap-1">
        <AlertTitle className="font-semibold text-foreground">
          {failed.length ? `Não foi possível ${stale ? "atualizar" : "carregar"} ${subject}` : "Acesso restrito"}
        </AlertTitle>
        <AlertDescription className="text-pretty">
          {failed.length > 0 && (stale ? "Os valores exibidos podem estar desatualizados." : "Verifique sua conexão e tente novamente.")}
          {denied.length > 0 && ` Você não tem permissão para consultar ${list.format(denied.map(item => item.label))}.`}
        </AlertDescription>
      </div>
    </div>
    {failed.length > 0 && <Button type="button" variant="outline" className="w-full px-3 sm:w-auto" onClick={onRetry}>
      <RefreshCwIcon aria-hidden="true" />Tentar novamente
    </Button>}
  </Alert>;
}
