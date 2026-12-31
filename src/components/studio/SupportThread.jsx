/** A support conversation, oldest first. Message text is shown as plain text. */
export function SupportThread({ messages = [], customerLabel }) {
  return (
    <ol className="space-y-3" aria-label="Conversation">
      {messages.map((m, i) => (
        <li key={`${m.at}-${i}`} className={`rounded-lg p-3 text-sm ${m.from === "support" ? "border border-primary/30 bg-primary/5" : "bg-secondary/40"}`}>
          <div className="mb-1 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{m.from === "support" ? "Advarix support" : customerLabel}</span>
            {" · "}<time dateTime={m.at}>{new Date(m.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time>
          </div>
          <p className="whitespace-pre-wrap break-words">{m.body}</p>
        </li>
      ))}
    </ol>
  );
}
