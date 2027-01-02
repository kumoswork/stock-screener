"""External chart links."""

from urllib.parse import urlencode


def quant_terminal_url(stock_code: str, market: str | None = None) -> str:
    code = str(stock_code).strip().upper().zfill(6)
    suffix = {"KOSPI": "KS", "코스피": "KS", "KOSDAQ": "KQ", "코스닥": "KQ"}.get(str(market).upper())
    symbol = f"YAHOO:{code}.{suffix}" if suffix else f"KRX:{code}"
    return "https://p01--quant-terminal--flpxz6vw2gpd.code.run/?" + urlencode({"symbol": symbol})


def tradingview_chart_url(stock_code: str) -> str:
    """국내 상장주 TradingView 차트 URL (KRX)."""
    code = str(stock_code).zfill(6)
    return f"https://kr.tradingview.com/chart/?symbol=KRX%3A{code}"
