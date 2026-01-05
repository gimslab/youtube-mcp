#!/usr/bin/env node

/**
 * YouTube MCP Server CLI Test Script
 * Usage: YOUTUBE_API_KEY="your-key" node test-cli.js
 */

import { spawn } from "child_process";
import * as readline from "readline";

const SERVER_PATH = "./build/index.js";

// Start the MCP server
const server = spawn("node", [SERVER_PATH], {
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env },
});

let messageId = 1;

// Send a JSON-RPC message to the server (newline-delimited JSON)
function sendMessage(method, params = {}) {
    const message = {
        jsonrpc: "2.0",
        id: messageId++,
        method,
        params,
    };
    server.stdin.write(JSON.stringify(message) + "\n");
    console.log(`\n📤 Sent: ${method}`);
}

// Send a notification (no id, no response expected)
function sendNotification(method, params = {}) {
    const message = {
        jsonrpc: "2.0",
        method,
        params,
    };
    server.stdin.write(JSON.stringify(message) + "\n");
    console.log(`📤 Notification: ${method}`);
}

// Handle responses from the server (newline-delimited JSON)
const serverRl = readline.createInterface({
    input: server.stdout,
    crlfDelay: Infinity,
});

serverRl.on("line", (line) => {
    if (!line.trim()) return;

    try {
        const response = JSON.parse(line);
        console.log("\n📥 Response:");

        if (response.result) {
            // Pretty print the result
            if (response.result.tools) {
                console.log("Available tools:");
                response.result.tools.forEach((tool, i) => {
                    console.log(`  ${i + 1}. ${tool.name} - ${tool.description}`);
                });
            } else if (response.result.content) {
                response.result.content.forEach((c) => {
                    if (c.type === "text") {
                        console.log(c.text);
                    }
                });
            } else if (response.result.serverInfo) {
                console.log(`Connected to: ${response.result.serverInfo.name} v${response.result.serverInfo.version}`);
            } else {
                console.log(JSON.stringify(response.result, null, 2));
            }
        } else if (response.error) {
            console.log("❌ Error:", response.error.message);
        } else {
            console.log(JSON.stringify(response, null, 2));
        }
    } catch (e) {
        // Not JSON, ignore
    }
});

// Interactive CLI
const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
});

console.log("=".repeat(60));
console.log("YouTube MCP Server CLI Tester");
console.log("=".repeat(60));
console.log("\nCommands:");
console.log("  list                        - List available tools");
console.log("  transcript <url> [lang]     - Get transcript");
console.log("  video <url>                 - Get video info");
console.log("  channel <id>                - Get channel info");
console.log("  search <query>              - Search videos");
console.log("  quit                        - Exit\n");

// Initialize the connection
sendMessage("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "test-cli", version: "1.0.0" },
});

// Send initialized notification after a short delay
setTimeout(() => {
    sendNotification("notifications/initialized", {});
}, 300);

function prompt() {
    rl.question("\n> ", (input) => {
        const parts = input.trim().split(" ");
        const cmd = parts[0];

        switch (cmd) {
            case "list":
                sendMessage("tools/list", {});
                break;

            case "transcript":
                if (parts[1]) {
                    sendMessage("tools/call", {
                        name: "get_transcript",
                        arguments: { url: parts[1], lang: parts[2] || "ko" },
                    });
                } else {
                    console.log("Usage: transcript <video_url> [lang]");
                }
                break;

            case "video":
                if (parts[1]) {
                    sendMessage("tools/call", {
                        name: "get_video_info",
                        arguments: { url: parts[1] },
                    });
                } else {
                    console.log("Usage: video <video_url>");
                }
                break;

            case "channel":
                if (parts[1]) {
                    sendMessage("tools/call", {
                        name: "get_channel_info",
                        arguments: { channelId: parts[1] },
                    });
                } else {
                    console.log("Usage: channel <channel_id>");
                }
                break;

            case "search":
                if (parts.slice(1).length > 0) {
                    sendMessage("tools/call", {
                        name: "search_videos",
                        arguments: { query: parts.slice(1).join(" "), maxResults: 5 },
                    });
                } else {
                    console.log("Usage: search <query>");
                }
                break;

            case "quit":
            case "exit":
                console.log("Bye!");
                server.kill();
                process.exit(0);
                break;

            default:
                if (cmd) {
                    console.log("Unknown command. Type 'list' to see available tools.");
                }
        }

        setTimeout(prompt, 300);
    });
}

setTimeout(prompt, 500);
