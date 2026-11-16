import type { NextConfig } from "next";

const nextConfig: NextConfig = {
	// Proxy the API so the browser only ever talks to this origin (phones, tunnels, HTTPS).
	async rewrites() {
		const target = process.env.API_PROXY_URL ?? "http://api:8000";

		return [
			{ source: "/api/:path*", destination: `${target}/api/:path*` },
			{ source: "/docs", destination: `${target}/docs` },
			{ source: "/openapi.json", destination: `${target}/openapi.json` },
		];
	},
};

export default nextConfig;
