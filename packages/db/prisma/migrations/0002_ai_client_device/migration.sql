-- AI clients (the AI runner, claude -p, agy -p) reach the MCP server with a device token.
ALTER TYPE "DeviceKind" ADD VALUE 'AI_CLIENT';
