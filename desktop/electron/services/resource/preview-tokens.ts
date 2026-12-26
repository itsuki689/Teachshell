import { randomUUID } from 'node:crypto';

interface Preview {
  id: string;
  root: string;
  mime: string;
}

/** Range reads refresh the token so opening another document evicts an idle preview first. */
export class PreviewTokens {
  private readonly entries = new Map<string, Preview>();

  issue(preview: Preview) {
    const token = randomUUID();
    this.entries.set(token, preview);
    if (this.entries.size > 100) this.entries.delete(this.entries.keys().next().value!);
    return token;
  }

  resolve(token: string, root: string) {
    const preview = this.entries.get(token);
    if (!preview || preview.root !== root) return;
    this.entries.delete(token);
    this.entries.set(token, preview);
    return preview;
  }

  clear() {
    this.entries.clear();
  }
}
