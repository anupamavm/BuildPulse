import type { NextConfig } from "next";

const target = process.env.API_PROXY_URL || "http://api:8000";

const nextConfig: NextConfig = {
	async rewrites() {
		return [
			{
				source: "/api/:path*",
				destination: `${target}/:path*`,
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
