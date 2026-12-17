/* GET /api/v1/trade — 파트너용 실거래가 (키 확인은 _middleware) */
import { tradeHandler } from '../trade.js';
export const onRequestGet = (ctx) => tradeHandler(ctx);
