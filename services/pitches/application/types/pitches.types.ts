// Upstream channel payload shape fetched from channels service
export interface UpstreamChannel {
  id: string;
  status: string;
  bible?: {
    tone?: string;
    bannedTopics?: string[];
    artStyle?: { basePrompt?: string };
  };
}
