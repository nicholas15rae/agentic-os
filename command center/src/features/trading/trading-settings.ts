import { useSettings, type SettingsState } from "@/stores/settings";
import { toTradingView } from "./analysis";
import { loadTickerPatch } from "./workspace";

export type TradingSettings = SettingsState["trading"];

/** Patch the trading settings, always merged onto the latest values (every Trading panel shares them). */
export function upTrading(patch: Partial<TradingSettings>): void {
  const st = useSettings.getState();
  st.set({ trading: { ...st.trading, ...patch } });
}

/** Click a position, order or watchlist row: that ticker into every linked chart. Display only. */
export function loadTicker(symbol: string): void {
  const p = loadTickerPatch(useSettings.getState().trading, symbol, toTradingView);
  if (p.symbol) upTrading(p);
}
