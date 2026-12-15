/**
 * Goes last inside a target="_blank" link. Sighted readers see the tab open;
 * a screen reader user hears nothing of it and finds Back no longer works.
 */
export default function NewTabNote() {
  return <span className="sr-only"> (opens in new tab)</span>;
}
