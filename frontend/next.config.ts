import type { NextConfig } from "next";

// The browser can call the API on the same address as the app (set
// NEXT_PUBLIC_API_URL to an empty string); Next.js passes those requests on
// to the API container. Rewrites are fixed when the app is built.
const target = process.env.API_PROXY_URL || "http://api:8000";

const nextConfig: NextConfig = {
	// Smaller production image: `next build` writes a self-contained server.
	output: "standalone",
	async rewrites() {
		return [
			{
				source: "/api/:path*",
				destination: `${target}/api/:path*`,
			},
			{
				source: "/docs",
				destination: `${target}/docs`,
			},
			{
				source: "/openapi.json",
				destination: `${target}/openapi.json`,
			},
		];
	},
};

export default nextConfig;
