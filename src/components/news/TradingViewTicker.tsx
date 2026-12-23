import { useEffect, useState } from "react";

/**
 * TradingView ticker tape rendered inside an isolated iframe after hydration so
 * server rendering stays clean and third-party embed scripts never execute in
 * the parent document (preventing React StrictMode unmount races).
 */
const SYMBOLS = [
  { proName: "FX_IDC:USDKES", title: "USD/KES" },
  { proName: "FX_IDC:EURKES", title: "EUR/KES" },
  { proName: "FX_IDC:GBPKES", title: "GBP/KES" },
  { proName: "FX_IDC:USDZAR", title: "USD/ZAR" },
  { proName: "FX_IDC:USDNGN", title: "USD/NGN" },
  { proName: "FX_IDC:USDGHS", title: "USD/GHS" },
  { proName: "TVC:UKOIL", title: "Brent crude" },
  { proName: "OANDA:XAUUSD", title: "Gold" },
  { proName: "COMEX:HG1!", title: "Copper" },
  { proName: "FOREXCOM:SPXUSD", title: "S&P 500" },
  { proName: "BITSTAMP:BTCUSD", title: "Bitcoin" },
];

function buildTickerIframeSrc(): string {
  const settings = {
    symbols: SYMBOLS,
    showSymbolLogo: true,
    isTransparent: true,
    displayMode: "adaptive",
    colorTheme: "light",
    locale: "en",
    width: "100%",
    height: 46,
    utm_source: window.location.hostname,
    utm_medium: "widget",
    utm_campaign: "ticker-tape",
    "page-uri": window.location.href,
  };
  return `https://www.tradingview-widget.com/embed-widget/ticker-tape/?locale=en#${encodeURIComponent(
    JSON.stringify(settings),
  )}`;
}

export function TradingViewTicker() {
  const [iframeSrc, setIframeSrc] = useState<string | null>(null);

  useEffect(() => {
    setIframeSrc(buildTickerIframeSrc());
  }, []);

  return (
    <div className="border-b border-border bg-background" aria-label="Market prices">
      <div className="h-[46px] overflow-hidden">
        {iframeSrc ? (
          <iframe
            src={iframeSrc}
            title="Market prices"
            loading="lazy"
            scrolling="no"
            className="block h-[46px] w-full border-0"
          />
        ) : null}
      </div>
    </div>
  );
}
