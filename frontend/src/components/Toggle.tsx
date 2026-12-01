// Перемикач «увімкнено / вимкнено»: дія діє одразу, тому це не галочка форми (S-54).
export default function Toggle({
  on,
  label,
  disabled,
  onChange,
}: {
  on: boolean;
  label: string;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="toggle"
      aria-checked={on}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation(); // рядок таблиці під перемикачем відкриває деталі
        onChange(!on);
      }}
    />
  );
}
