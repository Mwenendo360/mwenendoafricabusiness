export const MWENENDO_LOGO_URL = "/mwenendo-logo.png";

export function MwenendoLogo({ className = "h-10 w-10" }: { className?: string }) {
  return <img src={MWENENDO_LOGO_URL} alt="Mwenendo" className={className} />;
}
