import type { Metadata } from "next";
import NavBar from "./NavBar";
import { AuthProvider } from "./components/auth";
import "./globals.css";

export const metadata: Metadata = {
  title: "Construction Site Reporter",
  description: "AI-powered daily construction site reporting",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        <AuthProvider>
          <NavBar />
          {children}
        </AuthProvider>
      </body>
    </html>
  );
}
