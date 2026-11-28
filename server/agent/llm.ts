/** One LLM interface. The model only writes wording; it never touches amounts, destinations or decisions. */
export interface Explainer {
  name: string;
  write(system: string, user: string): Promise<string | null>;
}

export class GroqExplainer implements Explainer {
  name = "groq:openai/gpt-oss-20b";
  constructor(private key: string, private model = "openai/gpt-oss-20b") {}
  async write(system: string, user: string) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 12_000);
    try {
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${this.key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: this.model, temperature: 0.3, max_tokens: 700, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
        signal: ctrl.signal,
      });
      if (!r.ok) return null;
      const j: any = await r.json();
      return String(j?.choices?.[0]?.message?.content ?? "").trim() || null;
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  }
}

export class TemplateExplainer implements Explainer {
  name = "template";
  async write() { return null; }
}

export const DISCLAIMER = "This is general information, not a diagnosis or medical advice. Only a qualified clinician can assess your health. If you have severe pain, very heavy bleeding, fainting or think you may be pregnant and are bleeding, seek urgent in-person care.";
