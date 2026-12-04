export const DESKTOP_MODELS = [
  {
    id: "qwen3-8b",
    file: "qwen3-8b-q4_k_m.gguf",
    url: "https://huggingface.co/Qwen/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf",
  },
  {
    id: "qwen3-4b",
    file: "qwen3-4b-q4_k_m.gguf",
    url: "https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf",
  },
  {
    id: "qwen3-0.6b",
    file: "qwen3-0.6b-q4_k_m.gguf",
    url: "https://huggingface.co/bartowski/Qwen_Qwen3-0.6B-GGUF/resolve/main/Qwen_Qwen3-0.6B-Q4_K_M.gguf",
  },
  {
    id: "qwen3-1.7b",
    file: "qwen3-1.7b-q4_k_m.gguf",
    url: "https://huggingface.co/bartowski/Qwen_Qwen3-1.7B-GGUF/resolve/main/Qwen_Qwen3-1.7B-Q4_K_M.gguf",
  },
  {
    id: "qwen2.5-1.5b",
    file: "qwen2.5-1.5b-instruct-q4_k_m.gguf",
    url: "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf",
  },
] as const;

export const MOBILE_MODELS = ["qwen3-0.6b", "qwen3-1.7b"] as const;

export type DesktopModelId = (typeof DESKTOP_MODELS)[number]["id"];
export type MobileModelId = (typeof MOBILE_MODELS)[number];
