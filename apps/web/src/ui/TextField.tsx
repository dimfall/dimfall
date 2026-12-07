import {
  TextField as AriaTextField,
  Input,
  Label,
  Text,
  type TextFieldProps,
} from "react-aria-components";

export interface FieldProps extends TextFieldProps {
  label: string;
  hint?: string;
  error?: string | undefined;
}

/** Labelled field: label above, hint or error below, 48px tall input. */
export function TextField({ label, hint, error, className, ...props }: FieldProps) {
  return (
    <AriaTextField
      {...props}
      isInvalid={props.isInvalid ?? Boolean(error)}
      className={`flex flex-col gap-2 ${typeof className === "string" ? className : ""}`}
    >
      <Label className="t-label">{label}</Label>
      <Input className="min-h-12 field px-4 t-body text-ink outline-hidden placeholder:text-ink-muted focus-visible:outline-2 focus-visible:outline-accent invalid:outline-2 invalid:outline-danger" />
      {error ? (
        <Text slot="errorMessage" className="t-meta text-danger">
          {error}
        </Text>
      ) : hint ? (
        <Text slot="description" className="t-meta text-ink-muted">
          {hint}
        </Text>
      ) : null}
    </AriaTextField>
  );
}
