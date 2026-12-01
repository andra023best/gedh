// Прапор країни (flag-icons, MIT; S-57). Емодзі-прапорів Windows не показує, тому — SVG.
// У коді лише адреси файлів; сам прапор завантажується, коли потрапляє на екран.
const FILES = import.meta.glob<string>('/node_modules/flag-icons/flags/4x3/??.svg', {
  query: '?url',
  import: 'default',
  eager: true,
});

export default function Flag({ iso2 }: { iso2?: string | null }) {
  const url = iso2 ? FILES[`/node_modules/flag-icons/flags/4x3/${iso2.toLowerCase()}.svg`] : undefined;
  // назва країни завжди поруч, тому для екранних читачів прапор — прикраса
  return <span className="flag">{url && <img src={url} alt="" loading="lazy" width={28} height={21} />}</span>;
}
