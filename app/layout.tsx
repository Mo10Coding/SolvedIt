import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SolvedIt — Someone has solved it before",
  description: "Practical answers from people who have been there.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
