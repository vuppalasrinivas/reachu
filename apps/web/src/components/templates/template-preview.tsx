import type { RenderedTemplate } from '@wa/shared';
import {
  Copy,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  MapPin,
  Phone,
  Reply,
  Video,
} from 'lucide-react';
import type { ReactNode } from 'react';

// Markers only count at word boundaries and hug their text, as in WhatsApp: snake_case_name stays plain.
const TOKEN =
  /(\{\{\s*[A-Za-z0-9_]+\s*\}\}|(?<!\w)\*[^*\s](?:[^*\n]*[^*\s])?\*(?!\w)|(?<!\w)_[^_\s](?:[^_\n]*[^_\s])?_(?!\w)|(?<!\w)~[^~\s](?:[^~\n]*[^~\s])?~(?!\w))/g;

/** WhatsApp-style formatting (*bold*, _italic_, ~strike~), with unfilled placeholders highlighted. */
export function formatWhatsAppText(text: string): ReactNode[] {
  return text.split(TOKEN).map((part, i) => {
    if (!part) return null;
    if (part.startsWith('{{'))
      return (
        <mark key={i} className="rounded bg-amber-200 px-0.5 text-amber-950" title="No value yet">
          {part}
        </mark>
      );
    const inner = part.slice(1, -1);
    if (part.length > 1 && part.startsWith('*') && part.endsWith('*'))
      return <strong key={i}>{inner}</strong>;
    if (part.length > 1 && part.startsWith('_') && part.endsWith('_'))
      return <em key={i}>{inner}</em>;
    if (part.length > 1 && part.startsWith('~') && part.endsWith('~'))
      return <s key={i}>{inner}</s>;
    return part;
  });
}

const MEDIA: Record<string, { icon: typeof ImageIcon; label: string }> = {
  IMAGE: { icon: ImageIcon, label: 'Image' },
  VIDEO: { icon: Video, label: 'Video' },
  DOCUMENT: { icon: FileText, label: 'Document' },
  LOCATION: { icon: MapPin, label: 'Location' },
};

const BUTTON_ICONS: Record<string, typeof Reply> = {
  QUICK_REPLY: Reply,
  URL: ExternalLink,
  PHONE_NUMBER: Phone,
  COPY_CODE: Copy,
};

/** How the message will look on the recipient's phone. */
export function TemplatePreview({ rendered }: { rendered: RenderedTemplate }) {
  const media =
    rendered.header && rendered.header.format !== 'TEXT'
      ? MEDIA[rendered.header.format]
      : undefined;
  return (
    <div className="rounded-lg bg-[#efeae2] p-4" aria-label="Message preview">
      <div className="max-w-sm rounded-lg rounded-tl-none bg-white p-2 text-sm shadow-sm">
        {media && (
          <div className="mb-2 flex h-36 flex-col items-center justify-center gap-1 rounded-md bg-slate-100 text-slate-500">
            <media.icon className="size-8" aria-hidden />
            <span className="text-xs">{media.label} added when you create a campaign</span>
          </div>
        )}
        <div className="px-1">
          {rendered.header?.text && (
            <p className="mb-1 font-semibold">{formatWhatsAppText(rendered.header.text)}</p>
          )}
          <p className="whitespace-pre-wrap break-words">{formatWhatsAppText(rendered.body)}</p>
          {rendered.footer && <p className="mt-1 text-xs text-slate-500">{rendered.footer}</p>}
          <p className="mt-0.5 text-right text-[10px] text-slate-400">10:30</p>
        </div>
      </div>
      {rendered.buttons.length > 0 && (
        <div className="mt-1 grid max-w-sm gap-1">
          {rendered.buttons.map((b, i) => {
            const Icon = BUTTON_ICONS[b.type] ?? Reply;
            return (
              <div
                key={i}
                className="flex items-center justify-center gap-1.5 rounded-lg bg-white py-2 text-sm font-medium text-sky-600 shadow-sm"
                title={b.url ?? b.phoneNumber}
              >
                <Icon className="size-4" aria-hidden /> {b.text}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
