'use client';

import { useActionState, useState, useEffect, useRef } from 'react';
import { submitFeedback } from '@/app/actions/feedback';
import { track } from '@/lib/analytics';

export default function FeedbackWidget() {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(submitFeedback, null);

  const toggleRef = useRef<HTMLButtonElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const thanksRef = useRef<HTMLParagraphElement>(null);

  // Closing always hands focus back to the button that opened the panel.
  // Left alone, it would fall to <body> once the focused control unmounts,
  // and a keyboard user would be sent back to the top of the page.
  const close = () => {
    setOpen(false);
    toggleRef.current?.focus();
  };

  useEffect(() => {
    if (open) messageRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (state?.success) {
      track('feedback_submit', {});
      // The form, and the textarea focus was in, is replaced by the thanks
      // message; focusing it is what gets it read out.
      thanksRef.current?.focus();
      const timer = setTimeout(close, 2000);
      return () => clearTimeout(timer);
    }
  }, [state?.success]);

  return (
    <aside aria-label="Feedback and tips" className="fixed bottom-4 right-4 z-50 flex flex-col items-end gap-2">
      {open && (
        <div
          id="feedback-panel"
          role="dialog"
          aria-labelledby="feedback-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape') close();
          }}
          className="w-72 rounded-lg border border-border bg-card shadow-lg p-4 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between">
            <h2 id="feedback-title" className="text-sm font-medium text-foreground">
              Send feedback
            </h2>
            <button
              type="button"
              onClick={close}
              className="-mr-1 inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:text-foreground text-lg leading-none"
              aria-label="Close"
            >
              ×
            </button>
          </div>

          {state?.success ? (
            <p ref={thanksRef} tabIndex={-1} className="text-sm text-success outline-none">
              Thanks! We&rsquo;ll look into it.
            </p>
          ) : (
            <form action={action} className="flex flex-col gap-3">
              <textarea
                ref={messageRef}
                name="message"
                aria-label="Feedback message"
                rows={4}
                required
                placeholder="e.g. Atlantic Theater Company only holds union auditions"
                className="w-full rounded-md border border-input px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent resize-none"
              />
              {state?.error && (
                <p role="alert" className="text-xs text-destructive">{state.error}</p>
              )}
              <button
                type="submit"
                disabled={pending}
                className="rounded-md bg-primary text-primary-foreground text-sm font-medium px-3 py-1.5 hover:bg-primary/85 transition-colors disabled:opacity-40"
              >
                {pending ? 'Sending…' : 'Send'}
              </button>
            </form>
          )}
        </div>
      )}

      <div className="flex items-center gap-2">
        {/* Shares the corner with Feedback because the footer button sat below
            the long audition list, where almost nobody scrolled to see it. */}
        <a
          href="https://www.buymeacoffee.com/theatergirl62"
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => track('tip_click', {})}
          className="rounded-full bg-[#FFDD00] text-black text-xs font-medium px-3 py-1.5 hover:bg-[#FFDD00]/85 transition-colors shadow-md"
        >
          <span aria-hidden="true">🌯 </span>Tip
          <span className="sr-only"> (buy me a burrito bowl, opens in a new tab)</span>
        </a>
        <button
          ref={toggleRef}
          type="button"
          aria-expanded={open}
          aria-controls={open ? 'feedback-panel' : undefined}
          onClick={() => setOpen((o) => !o)}
          className="rounded-full bg-primary text-primary-foreground text-xs font-medium px-3 py-1.5 hover:bg-primary/85 transition-colors shadow-md"
        >
          Feedback
        </button>
      </div>
    </aside>
  );
}
