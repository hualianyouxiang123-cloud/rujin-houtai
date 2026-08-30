import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "入金后台",
  description: "客户跟单、红黑走势与派奖统计",
  icons: {
    icon: [
      { url: "/deposit-console.svg?v=1", type: "image/svg+xml" },
    ],
    apple: [{ url: "/deposit-console.svg?v=1", type: "image/svg+xml" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#101827",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
