// Chat history is kept only on this phone (localStorage), one list per signed-in account.

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  error?: string;
};

const KEEP = 300; // older messages are dropped from the phone; the sheet keeps the money data

function key(email: string) {
  return `finance-chat:v1:messages:${email.toLowerCase()}`;
}

export function loadMessages(email: string): ChatMessage[] {
  try {
    const raw = localStorage.getItem(key(email));
    const list = raw ? (JSON.parse(raw) as ChatMessage[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveMessages(email: string, messages: ChatMessage[]) {
  try {
    localStorage.setItem(key(email), JSON.stringify(messages.slice(-KEEP)));
  } catch {
    // Storage full or blocked (private mode): the chat still works, it just won't be remembered.
  }
}

export function clearMessages(email: string) {
  localStorage.removeItem(key(email));
}

export function newId() {
  return crypto.randomUUID();
}
