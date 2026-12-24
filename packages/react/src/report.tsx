import { captureUserReport, getClient } from "@tracova/core";
import { cloneElement, useEffect, useRef, useState, type CSSProperties, type FormEvent, type MouseEvent, type ReactElement } from "react";

/** Every word of the dialog, to translate or change. */
export interface ReportWords {
  button: string;
  title: string;
  problem: string;
  question: string;
  message: string;
  hint: string;
  name: string;
  optional: string;
  contact: string;
  send: string;
  cancel: string;
  thanks: string;
  close: string;
  failed: string;
}

const WORDS: ReportWords = {
  button: "Report a problem",
  title: "Report a problem",
  problem: "A problem",
  question: "A question",
  message: "What happened?",
  hint: "Please leave out passwords and card numbers.",
  name: "Your name",
  optional: "(optional)",
  contact: "Email address or phone number",
  send: "Send",
  cancel: "Cancel",
  thanks: "Thank you. We received your message.",
  close: "Close",
  failed: "This could not be sent. Please try again later.",
};

export interface ReportProblemProps {
  /** What opens the dialog; a plain button by default. It gets an onClick. */
  trigger?: ReactElement<{ onClick?: (e: MouseEvent) => void }>;
  /** Whether to ask how the person can be answered (default "optional"). */
  contact?: "optional" | "required" | "none";
  /** The event it is about, e.g. from an ErrorBoundary's fallback. Default:
   * the last error of the past ten minutes. */
  eventId?: string;
  /** The dialog's words, e.g. in another language. */
  words?: Partial<ReportWords>;
  /** Class of the dialog. Without one it follows the browser's light or dark colours. */
  className?: string;
  onSent?: (reportId: string) => void;
}

const box: CSSProperties = { display: "flex", flexDirection: "column", gap: 14 };
const label: CSSProperties = { display: "flex", flexDirection: "column", gap: 4 };
// 16 px: iOS zooms into a field with smaller text.
const field: CSSProperties = { font: "inherit", fontSize: 16, padding: "8px 10px", width: "100%", boxSizing: "border-box" };
const small: CSSProperties = { fontSize: "0.85em", opacity: 0.75 };
const row: CSSProperties = { display: "flex", justifyContent: "flex-end", gap: 8 };
const button: CSSProperties = { font: "inherit", padding: "8px 14px", cursor: "pointer" };

/** A button and a dialog in which your users tell you what is wrong. It is
 * never part of a session replay. */
export function ReportProblem({ trigger, words, ...props }: ReportProblemProps): ReactElement {
  const [open, setOpen] = useState(false);
  const w = { ...WORDS, ...words };
  const show = trigger
    ? cloneElement(trigger, {
        onClick: (e: MouseEvent) => {
          trigger.props.onClick?.(e);
          if (!e.defaultPrevented) setOpen(true);
        },
      })
    : <button type="button" onClick={() => setOpen(true)}>{w.button}</button>;
  return (
    <>
      {show}
      {open && <Dialog {...props} w={w} onClose={() => setOpen(false)} />}
    </>
  );
}

function Dialog({ contact = "optional", eventId, className, onSent, onClose, w }: Omit<ReportProblemProps, "trigger" | "words"> & { w: ReportWords; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<"writing" | "sent" | "failed">("writing");
  // Shown to the person, who may change or remove it before anything is sent.
  const [known] = useState(() => {
    const { email } = getClient()?.user ?? {};
    return typeof email === "string" ? email : "";
  });
  useEffect(() => {
    const d = dialog.current;
    // The browser keeps the focus inside, and closes it with Escape.
    if (d?.showModal) d.showModal();
    else d?.setAttribute("open", "");
  }, []);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    // The dialog may be rendered inside a form of the application.
    e.stopPropagation();
    const data = new FormData(e.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const reach = text("contact");
    const id = captureUserReport({
      message: text("message"), kind: text("kind") === "question" ? "question" : "problem", ...(eventId ? { eventId } : {}),
      ...(text("name") ? { name: text("name") } : {}), ...(reach ? (reach.includes("@") ? { email: reach } : { phone: reach }) : {}),
    });
    setState(id ? "sent" : "failed");
    if (id) onSent?.(id);
  };

  return (
    <dialog
      ref={dialog} aria-label={w.title} data-tracova-block="" onClose={onClose} className={className}
      style={className ? undefined : { colorScheme: "light dark", width: "min(30rem, calc(100vw - 2rem))", boxSizing: "border-box", padding: 20, border: "1px solid GrayText", borderRadius: 12, background: "Canvas", color: "CanvasText" }}
    >
      {state === "sent" ? (
        <div role="status" style={box}>
          <p style={{ margin: 0 }}>{w.thanks}</p>
          <div style={row}><button type="button" style={button} onClick={onClose}>{w.close}</button></div>
        </div>
      ) : (
        <form style={box} onSubmit={submit}>
          <strong style={{ fontSize: "1.15em" }}>{w.title}</strong>
          <div style={{ display: "flex", gap: 16 }}>
            <label><input type="radio" name="kind" value="problem" defaultChecked /> {w.problem}</label>
            <label><input type="radio" name="kind" value="question" /> {w.question}</label>
          </div>
          <label style={label}>
            {w.message}
            <textarea name="message" required maxLength={4000} rows={4} style={field} />
            <span style={small}>{w.hint}</span>
          </label>
          {contact !== "none" && (
            <>
              <label style={label}>{w.name} {w.optional}<input name="name" autoComplete="name" maxLength={100} style={field} /></label>
              <label style={label}>{w.contact}{contact === "optional" && ` ${w.optional}`}<input name="contact" autoComplete="email" maxLength={320} required={contact === "required"} defaultValue={known} style={field} /></label>
            </>
          )}
          {state === "failed" && <p role="alert" style={{ margin: 0 }}>{w.failed}</p>}
          <div style={row}>
            <button type="button" style={button} onClick={onClose}>{w.cancel}</button>
            <button type="submit" style={button}>{w.send}</button>
          </div>
        </form>
      )}
    </dialog>
  );
}
