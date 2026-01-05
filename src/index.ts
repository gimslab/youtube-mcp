#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
    CallToolRequestSchema,
    ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { YoutubeTranscript } from "youtube-transcript-plus";
import { z } from "zod";

// YouTube API base URL
const YOUTUBE_API_BASE = "https://www.googleapis.com/youtube/v3";

// Get API key from environment
const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY;

// Helper function to extract video ID from URL
function extractVideoId(urlOrId: string): string {
    // If it's already a video ID (11 characters, alphanumeric with - and _)
    if (/^[a-zA-Z0-9_-]{11}$/.test(urlOrId)) {
        return urlOrId;
    }

    // Try to extract from various URL formats
    const patterns = [
        /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/v\/)([a-zA-Z0-9_-]{11})/,
        /youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/,
    ];

    for (const pattern of patterns) {
        const match = urlOrId.match(pattern);
        if (match) {
            return match[1];
        }
    }

    throw new Error(`Invalid YouTube URL or video ID: ${urlOrId}`);
}

// Tool input schemas
const GetTranscriptSchema = z.object({
    url: z.string().describe("YouTube video URL or video ID"),
    lang: z.string().default("en").describe("Language code for transcript (e.g., 'ko', 'en')"),
});

const GetVideoInfoSchema = z.object({
    url: z.string().describe("YouTube video URL or video ID"),
});

const GetChannelInfoSchema = z.object({
    channelId: z.string().describe("YouTube channel ID"),
});

const SearchVideosSchema = z.object({
    query: z.string().describe("Search query"),
    maxResults: z.number().min(1).max(50).default(10).describe("Maximum number of results (1-50)"),
});

// API helper function
async function youtubeApiRequest(endpoint: string, params: Record<string, string>): Promise<any> {
    if (!YOUTUBE_API_KEY) {
        throw new Error("YouTube API key not configured. Set YOUTUBE_API_KEY environment variable.");
    }

    const url = new URL(`${YOUTUBE_API_BASE}/${endpoint}`);
    url.searchParams.set("key", YOUTUBE_API_KEY);
    for (const [key, value] of Object.entries(params)) {
        url.searchParams.set(key, value);
    }

    const response = await fetch(url.toString());
    if (!response.ok) {
        const error = await response.text();
        throw new Error(`YouTube API error: ${response.status} - ${error}`);
    }

    return response.json();
}

// Tool implementations
async function getTranscript(url: string, lang: string): Promise<string> {
    const videoId = extractVideoId(url);

    // Helper function to format transcript
    const formatTranscript = (transcript: Array<{ offset: number; text: string }>): string => {
        if (!transcript || transcript.length === 0) {
            throw new Error("No transcript available for this video. The video may not have captions.");
        }

        const formatted = transcript.map((item) => {
            // offset is in seconds
            const totalSeconds = Math.floor(item.offset);
            const minutes = Math.floor(totalSeconds / 60);
            const seconds = totalSeconds % 60;
            const timestamp = `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
            return `[${timestamp}] ${item.text}`;
        });

        return formatted.join("\n");
    };

    try {
        const transcript = await YoutubeTranscript.fetchTranscript(videoId, { lang });
        return formatTranscript(transcript);
    } catch (error) {
        // Try without language specification if the specified language fails
        try {
            const transcript = await YoutubeTranscript.fetchTranscript(videoId);
            return formatTranscript(transcript);
        } catch (fallbackError) {
            throw new Error(`Failed to fetch transcript: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
}

async function getVideoInfo(url: string): Promise<string> {
    const videoId = extractVideoId(url);

    const data = await youtubeApiRequest("videos", {
        part: "snippet,statistics,contentDetails",
        id: videoId,
    });

    if (!data.items || data.items.length === 0) {
        throw new Error(`Video not found: ${videoId}`);
    }

    const video = data.items[0];
    const snippet = video.snippet;
    const stats = video.statistics;
    const details = video.contentDetails;

    // Parse duration (ISO 8601 format like PT1H2M3S)
    const durationMatch = details.duration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
    const hours = durationMatch?.[1] || "0";
    const minutes = durationMatch?.[2] || "0";
    const seconds = durationMatch?.[3] || "0";
    const duration =
        parseInt(hours) > 0
            ? `${hours}:${minutes.padStart(2, "0")}:${seconds.padStart(2, "0")}`
            : `${minutes}:${seconds.padStart(2, "0")}`;

    return `# ${snippet.title}

**Channel**: ${snippet.channelTitle}
**Published**: ${new Date(snippet.publishedAt).toLocaleDateString()}
**Duration**: ${duration}

## Statistics
- Views: ${parseInt(stats.viewCount).toLocaleString()}
- Likes: ${parseInt(stats.likeCount || 0).toLocaleString()}
- Comments: ${parseInt(stats.commentCount || 0).toLocaleString()}

## Description
${snippet.description}

## Tags
${snippet.tags?.join(", ") || "No tags"}`;
}

async function getChannelInfo(channelId: string): Promise<string> {
    // Get channel details
    const channelData = await youtubeApiRequest("channels", {
        part: "snippet,statistics,contentDetails",
        id: channelId,
    });

    if (!channelData.items || channelData.items.length === 0) {
        throw new Error(`Channel not found: ${channelId}`);
    }

    const channel = channelData.items[0];
    const snippet = channel.snippet;
    const stats = channel.statistics;

    // Get recent videos
    const uploadsPlaylistId = channel.contentDetails?.relatedPlaylists?.uploads;
    let recentVideos = "";

    if (uploadsPlaylistId) {
        const playlistData = await youtubeApiRequest("playlistItems", {
            part: "snippet",
            playlistId: uploadsPlaylistId,
            maxResults: "5",
        });

        if (playlistData.items && playlistData.items.length > 0) {
            recentVideos = playlistData.items
                .map((item: any, index: number) => {
                    const videoSnippet = item.snippet;
                    return `${index + 1}. [${videoSnippet.title}](https://youtube.com/watch?v=${videoSnippet.resourceId.videoId}) - ${new Date(videoSnippet.publishedAt).toLocaleDateString()}`;
                })
                .join("\n");
        }
    }

    return `# ${snippet.title}

**Created**: ${new Date(snippet.publishedAt).toLocaleDateString()}
**Country**: ${snippet.country || "Not specified"}

## Description
${snippet.description}

## Statistics
- Subscribers: ${stats.hiddenSubscriberCount ? "Hidden" : parseInt(stats.subscriberCount).toLocaleString()}
- Total Videos: ${parseInt(stats.videoCount).toLocaleString()}
- Total Views: ${parseInt(stats.viewCount).toLocaleString()}

## Recent Videos
${recentVideos || "No videos found"}`;
}

async function searchVideos(query: string, maxResults: number): Promise<string> {
    const data = await youtubeApiRequest("search", {
        part: "snippet",
        q: query,
        type: "video",
        maxResults: maxResults.toString(),
        order: "relevance",
    });

    if (!data.items || data.items.length === 0) {
        return "No videos found for the given query.";
    }

    const results = data.items.map((item: any, index: number) => {
        const snippet = item.snippet;
        return `## ${index + 1}. ${snippet.title}

- **Video ID**: ${item.id.videoId}
- **Channel**: ${snippet.channelTitle}
- **Published**: ${new Date(snippet.publishedAt).toLocaleDateString()}
- **URL**: https://youtube.com/watch?v=${item.id.videoId}

${snippet.description.slice(0, 200)}${snippet.description.length > 200 ? "..." : ""}
`;
    });

    return `# Search Results for "${query}"\n\n${results.join("\n---\n\n")}`;
}

// Create and configure MCP server
const server = new Server(
    {
        name: "youtube-mcp",
        version: "1.0.0",
    },
    {
        capabilities: {
            tools: {},
        },
    }
);

// Register tool list handler
server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools: Array<{
        name: string;
        description: string;
        inputSchema: {
            type: string;
            properties: Record<string, unknown>;
            required: string[];
        };
    }> = [
            {
                name: "get_transcript",
                description:
                    "Extract transcript/subtitles from a YouTube video. Works without API key.",
                inputSchema: {
                    type: "object",
                    properties: {
                        url: {
                            type: "string",
                            description: "YouTube video URL or video ID",
                        },
                        lang: {
                            type: "string",
                            description: "Language code for transcript (e.g., 'ko', 'en')",
                            default: "en",
                        },
                    },
                    required: ["url"],
                },
            },
        ];

    // Add API-dependent tools only if API key is configured
    if (YOUTUBE_API_KEY) {
        tools.push(
            {
                name: "get_video_info",
                description:
                    "Get metadata for a YouTube video including title, description, view count, likes, and more.",
                inputSchema: {
                    type: "object",
                    properties: {
                        url: {
                            type: "string",
                            description: "YouTube video URL or video ID",
                        },
                    },
                    required: ["url"],
                },
            },
            {
                name: "get_channel_info",
                description:
                    "Get information about a YouTube channel including subscriber count, video count, and recent uploads.",
                inputSchema: {
                    type: "object",
                    properties: {
                        channelId: {
                            type: "string",
                            description: "YouTube channel ID",
                        },
                    },
                    required: ["channelId"],
                },
            },
            {
                name: "search_videos",
                description: "Search for YouTube videos by keyword.",
                inputSchema: {
                    type: "object",
                    properties: {
                        query: {
                            type: "string",
                            description: "Search query",
                        },
                        maxResults: {
                            type: "number",
                            description: "Maximum number of results (1-50)",
                            default: 10,
                        },
                    },
                    required: ["query"],
                },
            }
        );
    }

    return { tools };
});

// Register tool call handler
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;

    try {
        switch (name) {
            case "get_transcript": {
                const parsed = GetTranscriptSchema.parse(args);
                const result = await getTranscript(parsed.url, parsed.lang);
                return {
                    content: [{ type: "text", text: result }],
                };
            }

            case "get_video_info": {
                const parsed = GetVideoInfoSchema.parse(args);
                const result = await getVideoInfo(parsed.url);
                return {
                    content: [{ type: "text", text: result }],
                };
            }

            case "get_channel_info": {
                const parsed = GetChannelInfoSchema.parse(args);
                const result = await getChannelInfo(parsed.channelId);
                return {
                    content: [{ type: "text", text: result }],
                };
            }

            case "search_videos": {
                const parsed = SearchVideosSchema.parse(args);
                const result = await searchVideos(parsed.query, parsed.maxResults);
                return {
                    content: [{ type: "text", text: result }],
                };
            }

            default:
                throw new Error(`Unknown tool: ${name}`);
        }
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        return {
            content: [{ type: "text", text: `Error: ${errorMessage}` }],
            isError: true,
        };
    }
});

// Start the server
async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error("YouTube MCP server running on stdio");
}

main().catch((error) => {
    console.error("Fatal error:", error);
    process.exit(1);
});
