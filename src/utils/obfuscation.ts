/**
 * Email Dispatch Utilities
 *
 * Constructs and dispatches mailto links dynamically on user interaction.
 */

function createMailtoUrl(to: string, subject?: string, body?: string): string {
  const cleanTo = to.trim();
  const params: string[] = [];
  if (subject) params.push(`subject=${encodeURIComponent(subject)}`);
  if (body) params.push(`body=${encodeURIComponent(body)}`);

  const query = params.length > 0 ? `?${params.join('&')}` : '';
  return `mailto:${cleanTo}${query}`;
}

/**
 * Safely dispatches a mailto intent dynamically upon human user interaction
 */
export function openMailClient(to: string, subject?: string, body?: string): void {
  const url = createMailtoUrl(to, subject, body);

  try {
    const link = document.createElement('a');
    link.href = url;
    link.rel = 'nofollow noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      document.body.removeChild(link);
    }, 100);
  } catch {
    window.location.href = url;
  }
}
