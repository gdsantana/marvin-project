import { sections } from "@/components/workspace-route-data";

export function generateStaticParams() {
  return [...sections, "new"].map(section => ({ section }));
}

export default function Section() { return null; }
