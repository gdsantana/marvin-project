import { Suspense, type ReactNode } from "react";
import "@fontsource-variable/geist/wght.css";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "./demo.css";
import { DemoWorkspace } from "./demo-workspace";

export const metadata = {
  title: "Demonstração | Marvin Finanças",
  description: "Explore o Marvin com dados fictícios e simule uma conversa com o Hermes.",
  icons: { icon: "/marvin.webp", apple: "/marvin.webp" },
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="pt-BR" className="dark"><body>
    <Suspense fallback={<p className="p-6">Preparando a demonstração…</p>}><DemoWorkspace /></Suspense>
    {children}
  </body></html>;
}
