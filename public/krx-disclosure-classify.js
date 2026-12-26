// Shared title-only classification for producer and local evidence viewer.
import {krxDilutiveTitle} from './krx-dilution-guard.js';

const misconduct=/(?:횡령|배임)(?:\s*[·ㆍ/]\s*(?:횡령|배임))?\s*(?:혐의|발생|고소|고발)/;
const cleared=/(?:횡령|배임).{0,20}(?:무혐의|혐의\s*없(?:음|다)|불송치|무죄)/;
export const materialKrxMisconduct=title=>typeof title==='string'&&misconduct.test(title)&&!cleared.test(title);

export function classifyDisclosure(title) {
  if (materialKrxMisconduct(title)) return 'misconduct';
  if (/매매거래정지|상장폐지(?:결정|사유)|부도발생|회생절차(?:개시|신청)/.test(title)) return 'continuity';
  if (/유상증자결정|회사합병결정|영업(?:양수|양도)결정/.test(title)) return 'corporate-action';
  // 전환사채·신주인수권부사채·전환청구 같은 희석 공시는 확대 차단 근거로 저장한다(public/krx-dilution-guard.js).
  if (krxDilutiveTitle(title)) return 'dilution';
  if (/영업\s*\(?잠정\)?\s*실적|매출액또는손익구조.*변경/.test(title)) return 'earnings';
  return null;
}
