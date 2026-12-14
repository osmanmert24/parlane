import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  agentRules: false,
  // Build alınmış uygulama arayüzü statik dosyalardan (out/) yükler, sunucu yok.
  output: "export",
};

export default nextConfig;
