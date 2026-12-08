/**
 * Slice C (msg 27): highlight @Name tokens in bubble text. Mentions are
 * stored as { userId, name } pairs in message metadata; this renders the
 * display names the sender typed as highlighted spans. Used for the
 * original text; translated text keeps the plain @Name tokens.
 */
export default function MentionText({ text, mentions = [] }) {
  if (!text) return null;
  const names = (mentions || []).map((item) => item?.name).filter(Boolean);
  if (!names.length) return <span>{text}</span>;
  // Longest names first so "Mary Jane" wins over "Mary".
  const sorted = [...names].sort((a, b) => b.length - a.length);
  const escaped = sorted.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`(@(?:${escaped.join('|')}))`, 'g');
  const parts = String(text).split(pattern);
  return (
    <span>
      {parts.map((part, index) => (
        part.startsWith('@') && sorted.some((name) => part === `@${name}`)
          ? <mark key={index} className="msg-mention">{part}</mark>
          : <span key={index}>{part}</span>
      ))}
    </span>
  );
}
