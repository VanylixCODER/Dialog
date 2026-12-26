// After Bencho's label-input: the label is the placeholder until you're in the field, then it
// lifts into the outline, which parts to make room.
import { useId, useState, type InputHTMLAttributes, type Ref } from "react";
import { Eye, EyeOff } from "lucide-react";
import { t } from "../lib/i18n";

export function Field({ label, error, type = "text", inputRef, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; inputRef?: Ref<HTMLInputElement> }) {
  const id = useId(), [show, setShow] = useState(false), secret = type === "password";
  return (
    <div className="field" data-error={error ? true : undefined}>
      <div className="field-box">
        <input {...p} ref={inputRef} id={id} type={secret && show ? "text" : type} placeholder=" " aria-invalid={!!error || undefined} aria-describedby={error ? id + "e" : undefined} />
        <fieldset aria-hidden="true"><legend><span>{label}</span></legend></fieldset>
        <label htmlFor={id}>{[...label].map((c, i) => <span key={i} style={{ "--i": i } as React.CSSProperties}>{c}</span>)}</label>
        {secret && <button type="button" className="field-eye" aria-label={t(show ? "hide_password" : "show_password")} onPointerDown={(e) => e.preventDefault()} onClick={() => setShow(!show)}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button>}
      </div>
      {error && <p className="field-err" id={id + "e"} role="alert">{error}</p>}
    </div>
  );
}
