import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DEFAULT_CONFIG = 'C:\\Users\\dev\\youtube-auto\\config.toml';
const DRAFT_PATH = path.join(ROOT, 'events', 'ai-monthly-event-draft.json');
const ACTIVE_PATH = path.join(ROOT, 'events', 'current-month-event.json');
const REPORT_PATH = path.join(ROOT, 'events', 'ai-monthly-event-report.json');
const EVIDENCE_CACHE_DIR = path.join(ROOT, 'events', 'cache', 'image-evidence');
const publish = process.argv.includes('--publish');
const validateOnly = process.argv.includes('--validate-only');
const diagnoseQuota = process.argv.includes('--diagnose-quota');
const refreshRetailer = process.argv.includes('--refresh-retailer');
const RETAILER_ORIGIN = 'https://www.ddorent.com';

function readGeminiSettings() {
  const configPath = process.env.YOUTUBE_AUTO_CONFIG || DEFAULT_CONFIG;
  const text = fs.readFileSync(configPath, 'utf8');
  const keys = [...text.matchAll(/^gemini_api_key(?:_(\d+))?\s*=\s*"([^"]+)"\s*$/gm)]
    .map(match => ({ slot: Number(match[1] || 1), key: match[2].trim() }))
    .filter(item => item.key && !/^(your_|dummy)/i.test(item.key))
    .sort((a, b) => a.slot - b.slot);
  const configuredModel = (text.match(/^gemini_model_name\s*=\s*"([^"]+)"\s*$/m) || [])[1] || 'gemini-2.5-flash';
  if (!keys.length) throw new Error('youtube-auto config.toml에서 Gemini API 키를 찾지 못했습니다.');
  return {
    keys,
    models: [...new Set([configuredModel.trim(), 'gemini-3.5-flash', 'gemini-3.5-flash-lite'])]
  };
}

function targetMonth() {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit'
  });
  const parts = Object.fromEntries(formatter.formatToParts(new Date()).map(part => [part.type, part.value]));
  return { year: Number(parts.year), month: Number(parts.month) };
}

function buildPrompt({ year, month }, officialEvent, supportingEvents = [], officialPageEvidence = [], extractedEvidence = null) {
  const supportingText = supportingEvents.map(event =>
    `- #${event.eventNo} ${event.title} (${event.start}~${event.end})\n  ${event.evidenceText || '본문 텍스트 없음'}\n  ${event.url}`
  ).join('\n');
  const pageText = officialPageEvidence.map(page => `- ${page.url}\n  ${page.text.slice(0, 1600)}`).join('\n').slice(0, 22000);
  const extractedText = extractedEvidence ? JSON.stringify(extractedEvidence, null, 2) : '- 없음';
  return `당신은 코웨이 공식 프로모션 검증 담당자입니다.
현재 대상 월은 ${year}년 ${month}월입니다.

아래 자료는 코웨이 공식 API와 공식 행사 원본 이미지에서 직접 수집했습니다.
행사명: ${officialEvent.title}
행사 기간: ${officialEvent.start} ~ ${officialEvent.end}
공식 대상 구분: ${officialEvent.templateTitles.join(', ')}
공식 상세 주소: ${officialEvent.url}
대표 행사 본문 근거: ${officialEvent.evidenceText || '본문 텍스트 없음'}

같은 달에 진행되는 공식 행사 전체:
${supportingText || '- 없음'}

코웨이 공식 홈페이지와 제품군 페이지 근거:
${pageText || '- 없음'}

공식 행사 이미지 1차 정밀 판독 결과:
${extractedText}

함께 제공된 공식 행사 이미지와 위 공식 본문을 모두 읽어 월 렌탈료, 적용 기간, 대상 제품, 제외 조건을 분석하세요.
대표 문구만 요약하지 말고, 제공된 해당 월 공식 행사를 하나도 빠뜨리지 말고 제품군/제품별 혜택으로 분리하세요.
1차 판독 결과에 같은 제품군의 서로 다른 혜택(예: 월 1만원과 반값, 약정별 서로 다른 기간)이 있으면 절대로 하나로 합치거나 덮어쓰지 말고 productBenefits 항목을 각각 만드세요.
각 행사의 대상 제품, 모델, 혜택 금액, 적용 개월, 약정 조건, 중복 가능 여부를 독립적으로 확인하세요.
특히 '월 렌탈료 1만원'과 '월 1만원 할인', '최대 24만원 할인', '24개월'은 전혀 다른 혜택이므로 혼동하지 마세요.
또한 '최대 24개월 무이자'는 카드 할부 안내일 뿐 렌탈료 행사 기간이 아닙니다. BEREX의 '렌탈료 1만원 24개월' 문구와 반드시 구분하세요.
정수기·공기청정기·비데뿐 아니라 BEREX 안마의자·매트리스·침대 프레임도 매월 빠짐없이 확인하세요. 특히 트리플체어, S03 매트리스, 마이 프레임처럼 제품별 기간이 다른 항목은 각각 기록하세요.
확인할 수 없는 내용은 추정하지 말고 confidence를 낮추세요.

아래 JSON 객체만 출력하세요. 설명이나 마크다운은 금지합니다.
{
  "schemaVersion": 2,
  "status": "draft",
  "year": ${year},
  "month": ${month},
  "campaignTitle": "한글 제목",
  "bannerTitle": "고객에게 가장 강하게 보일 한 줄",
  "bannerDescription": "대상 제품과 핵심 혜택 한 줄",
  "badge": "${year}년 ${month}월 ... 프로모션",
  "heroLine1": "첫 번째 짧은 문장",
  "heroEmphasis": "강조할 짧은 문장",
  "lead": "고객용 설명 한 줄",
  "normalPriceText": "공식 근거가 있을 때만 정상가 또는 가격대, 없으면 빈 문자열",
  "promoPrice": 10000,
  "durationText": "제품별 적용 기간 요약",
  "eventPeriod": "공식 행사 시작일 ~ 종료일",
  "contractDurationRules": [{"contractYears": 3, "benefitMonths": 3}],
  "eligibleCategories": ["정수기", "공기청정기", "비데"],
  "benefitItems": ["혜택 1", "혜택 2", "혜택 3"],
  "productBenefits": [
    {
      "category": "비데",
      "productNames": ["공식 확인 제품명"],
      "models": ["공식 확인 모델명"],
      "benefitType": "monthly_price|monthly_discount|half_price|other",
      "benefitText": "제품별 핵심 혜택",
      "promoPrice": 10000,
      "discountAmount": 0,
      "discountRate": null,
      "durationMonths": 12,
      "contractYears": [],
      "matchCategory": false,
      "afterPriceText": "혜택 종료 후 가격을 공식 확인했을 때만 기재",
      "conditions": ["약정/신규/제외 조건"],
      "sourceUrl": "코웨이 공식 주소"
    }
  ],
  "additionalPromotions": [
    {
      "title": "첫만남/타사보상/패키지 등 별도 혜택",
      "type": "water_purifier_trade_in|first_customer|package|card_installment|other",
      "category": "공식 대상 제품군",
      "models": [],
      "productNames": [],
      "promoPrice": null,
      "discountAmount": null,
      "totalDiscountAmount": null,
      "discountRate": null,
      "durationMonths": null,
      "contractYears": [],
      "benefitText": "정확한 금액과 기간",
      "conditions": ["적용 대상과 중복 여부"],
      "sourceUrl": "코웨이 공식 주소"
    }
  ],
  "exclusions": ["재렌탈/법인/임직원/중복 할인 등 공식 제외 조건"],
  "notices": ["정확한 적용 조건", "제외 또는 종료 후 조건", "상담 전 확인사항"],
  "cta": "상담 유도 문구",
  "sourceUrls": ["https://m.coway.com/..."],
  "confidence": 0.0,
  "evidenceSummary": "공식 페이지에서 확인한 핵심 근거"
}

검증 규칙:
- 대상 월이 아닌 행사는 제외합니다.
- 제공된 해당 월 공식 행사 전체를 검토하고, 상품·렌탈·할인·패키지·보상·신규고객 혜택은 모두 productBenefits 또는 additionalPromotions에 반영합니다.
- promoPrice는 숫자만 사용합니다.
- 적용 기간과 제외 품목을 notices에 반드시 적습니다.
- productBenefits에는 공식 근거로 확인된 제품별 혜택을 모두 기록합니다. 최소 1개가 필요합니다.
- productNames와 models는 공식 자료에서 직접 확인한 값만 기록하고 모르면 빈 배열로 둡니다.
- BEREX는 안마의자와 매트리스·프레임을 서로 다른 productBenefits 항목으로 분리합니다.
- durationMonths는 '월 렌탈료 1만원'이 유지되는 개월 수만 기록합니다. 최대 할인액을 개월 수로 바꾸지 마세요.
- 약정 연수별 혜택 개월이 공식 확인되면 contractDurationRules에 모두 기록합니다.
- 행사 기간은 eventPeriod에, 제외·중복 불가·해약 조건은 exclusions에 빠짐없이 기록합니다.
- 타사보상, 첫만남, 패키지 등은 additionalPromotions에 별도로 기록합니다.
- 모든 1차 판독 항목의 공식 sourceUrl과 모델, 제품명, 숫자 필드, 약정 기간을 해당 결과 항목에 그대로 유지합니다. 대상 모델이나 금액이 다른 행은 각각 기록합니다. 카드 할부 개월 수는 additionalPromotions의 durationMonths에 기록합니다.
- 타사 정수기 보상 행사는 정액 할인 금액과 적용 기간이 같은 모델끼리 묶어 별도 항목으로 작성합니다. 공식 자료로 모델이 확인되면 해당 항목에 "type": "water_purifier_trade_in"과 "models": ["모델명"]을 추가합니다. 대상 정수기가 명시된 월 렌탈료 혜택의 productBenefits 항목에는 "matchCategory": false를 추가합니다.
- sourceUrls에는 반드시 ${officialEvent.url}을 넣습니다.
- 공식 근거가 충분할 때만 confidence를 0.85 이상으로 지정합니다.`;
}

function buildEvidencePrompt({ year, month }, events) {
  const eventList = events.map(event => `#${event.eventNo} ${event.title} (${event.start}~${event.end}) ${event.url}\n대상 구분: ${event.templateTitles.join(', ')}\n공식 본문: ${event.evidenceText || '없음'}`).join('\n');
  return `당신은 코웨이 공식 행사 이미지의 정밀 판독 담당자입니다.
대상 월은 ${year}년 ${month}월입니다. 아래 공식 행사 목록과 함께 제공된 원본 이미지를 확대해서 읽으세요.
${eventList}

광고의 대표 문구만 보지 말고 표, 작은 글씨, 각주, 약정별 조건을 모두 읽으세요.
특히 각 제품군별로 월 1만원, 반값, 할인금액, 적용 개월 수가 서로 다르면 각각 별도 claim으로 기록하세요.
'최대 18개월 반값', '12개월 월 1만원', '24개월 무이자'처럼 성격이 다른 문구를 합치지 마세요.
확인되지 않은 값은 추정하지 말고 null 또는 빈 배열로 두세요.
동시구매 할인은 원문에 정확한 모델 조합, 정률 할인, 약정 할인가 기준이 모두 명시된 경우에만 combinationModels와 combinationConfirmed=true를 기록하세요. 대상 제품 목록, 예시 요금이나 최대 할인율만 확인되면 combinationConfirmed는 false입니다.
타사 정수기 보상, 첫만남, 패키지와 카드 행사는 별도 claim으로 판독하세요. 타사보상의 10%와 월 정액 추가 할인은 각각 discountRate와 discountAmount에, 최대 24만원 같은 전체 기간 합계는 totalDiscountAmount에 기록합니다. 모델이 없는 대표 배너의 합계에서 월별 금액이나 개월 수를 역산하지 마세요. 금액이나 적용 기간이 다른 모델은 별도 claim으로 구분하고, 1만원 렌탈료는 promoPrice에만 기록합니다.

아래 JSON만 출력하세요.
{
  "claims": [
    {
      "eventNo": 408,
      "category": "비데",
      "productNames": [],
      "models": [],
      "benefitType": "monthly_price|monthly_discount|half_price|water_purifier_trade_in|first_customer|package|card_installment|other",
      "benefitText": "이미지에서 확인한 문구",
      "promoPrice": null,
      "discountAmount": null,
      "totalDiscountAmount": null,
      "discountRate": null,
      "durationMonths": null,
      "contractYears": [],
      "combinationModels": [],
      "combinationConfirmed": false,
      "conditions": [],
      "sourceUrl": "코웨이 공식 행사 주소",
      "evidenceQuote": "근거가 되는 짧은 원문"
    }
  ],
  "categoryCoverage": [
    { "category": "비데", "checked": true, "claimCount": 1 }
  ],
  "unreadableAreas": []
}`;
}

function compactDate(value) {
  return String(value || '').replace(/\D/g, '').slice(0, 8);
}

function monthBounds({ year, month }) {
  const lastDay = new Date(year, month, 0).getDate();
  return {
    start: Number(`${year}${String(month).padStart(2, '0')}01`),
    end: Number(`${year}${String(month).padStart(2, '0')}${String(lastDay).padStart(2, '0')}`)
  };
}

function getStartingEventNo() {
  try {
    const active = JSON.parse(fs.readFileSync(ACTIVE_PATH, 'utf8'));
    const numbers = (active.sourceUrls || []).map(url => Number((String(url).match(/[?&]eventno=(\d+)/i) || [])[1])).filter(Boolean);
    if (numbers.length) return Math.max(...numbers);
  } catch (_) {}
  return 400;
}

async function fetchCowayEvent(eventNo) {
  const url = `https://www.coway.com/core/feventplan/${eventNo}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0',
        'Referer': `https://www.coway.com/event/detail?eventno=${eventNo}`,
        'X-Requested-With': 'XMLHttpRequest'
      },
      signal: controller.signal
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.code !== 200 || !payload?.obj?.eventPlan) return null;
    const eventPlan = payload.obj.eventPlan;
    const detailMarkup = [eventPlan.mblhtmlmap, eventPlan.pchtmlmap, eventPlan.mblhtmlbotmap, eventPlan.pchtmlbotmap].filter(Boolean);
    const templateTitles = (Array.isArray(payload.obj.tpl) ? payload.obj.tpl : []).map(item => String(item.tplttl || '').trim()).filter(Boolean);
    const images = (Array.isArray(payload.obj.imgList) ? payload.obj.imgList : []).map(item => ({
      type: String(item.imgclcd || ''),
      url: String(item.bnrimgloc || ''),
      name: String(item.bnrimg || '')
    })).filter(item => /^https:\/\//i.test(item.url));
    return {
      eventNo,
      title: String(eventPlan.eventttl || '').trim(),
      start: compactDate(eventPlan.stdate),
      end: compactDate(eventPlan.enddate),
      templateTitles,
      images,
      detailUrls: [...new Set([eventPlan.mbliframelnk, eventPlan.pciframelnk].filter(value => eventSourceKey(value)))],
      relatedEventNos: [...new Set(detailMarkup.flatMap(html => [...html.matchAll(/\beventno=(\d+)/gi)].map(match => Number(match[1]))))],
      mobileMarkup: eventPlan.mblhtmlmap || eventPlan.pchtmlmap || '',
      evidenceText: extractHtmlEvidence([
        eventPlan.pchtmlmap, eventPlan.pchtmlbotmap,
        eventPlan.mblhtmlmap, eventPlan.mblhtmlbotmap,
        eventPlan.eventdesc, eventPlan.ntcdesc
      ].join(' ')),
      url: `https://m.coway.com/event/detail?eventno=${eventNo}`
    };
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function extractTradeInProductTable(markup) {
  const html = String(markup || '').replace(/<!--[\s\S]*?-->/g, '');
  const sections = html.split(/<div class=["']u_evt_cont main_cont event_02["'][^>]*>/gi).slice(1);
  const table = sections.find(section => /\d+\s*개월간\s*최대\s*월\s*\d+\s*만원\s*할인/.test(section));
  const caption = table?.match(/(\d+)\s*개월간\s*최대\s*월\s*(\d+)\s*만원\s*할인/);
  if (!caption) return null;
  const groups = new Map();
  for (const [card] of table.matchAll(/<li\b[^>]*>[\s\S]*?<\/li>/gi)) {
    const badge = card.match(/<div\b[^>]*class=["'][^"']*\b(icon_sale(?:_one)?)\b/i)?.[1];
    if (!badge) continue;
    const models = [...card.matchAll(/<span[^>]*>\s*([A-Z]{2,6}-\d{3,5}[A-Z]{0,3}(?:_[A-Z0-9]+)?)\s*<\/span>/gi)].map(match => match[1]);
    if (models.length) groups.set(badge, new Set([...(groups.get(badge) || []), ...models]));
  }
  if (!groups.size) return null;
  const badges = [...groups].map(([badge, models]) => ({
    models: [...models],
    url: html.match(new RegExp(`\\.img_box\\.${badge}::after\\s*\\{[^}]*?url\\(['"]?(https://mall\\.cowaystatic\\.com/[^'")]+)`, 'i'))?.[1]
  }));
  if (badges.some(badge => !badge.url)) return null;
  return { durationMonths: Number(caption[1]), maximumAmount: Number(caption[2]) * 10000, badges };
}

function extractHtmlEvidence(html, maxLength = 14000) {
  const text = String(html || '')
    .replace(/<img[^>]+alt=["']([^"']+)["'][^>]*>/gi, ' $1 ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
  const keywords = ['만원', '개월', '반값', '할인', '타사', '첫만남', '패키지', '정수기', '비데', '청정기', '렌탈료', '약정', 'BEREX', '비렉스', '안마의자', '트리플체어', '매트리스', 'S03', '마이 프레임'];
  const snippets = [];
  keywords.forEach(keyword => {
    let cursor = 0;
    while (snippets.length < 80) {
      const found = text.indexOf(keyword, cursor);
      if (found < 0) break;
      snippets.push(text.slice(Math.max(0, found - 170), Math.min(text.length, found + 330)).trim());
      cursor = found + keyword.length;
    }
  });
  const unique = [...new Set(snippets)];
  return (unique.length ? unique.join(' | ') : text).slice(0, maxLength);
}

async function fetchOfficialPageEvidence() {
  const urls = [
    'https://www.coway.com/',
    'https://www.coway.com/product/bidet-softener/all/lulu-bidet',
    'https://www.coway.com/product/water-care/all/water-purifier',
    'https://www.coway.com/product/air-care/all/air-purifier',
    'https://www.coway.com/product/kitchen-care/all/all',
    'https://www.coway.com/product/living-care/all/all',
    'https://www.coway.com/product/berex/product',
    'https://www.coway.com/product/berex-bed/all/all',
    'https://www.coway.com/product/berex-massage/all/all'
  ];
  const discoveredProductUrls = new Set();
  const pages = await Promise.all(urls.map(async url => {
    try {
      const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
      if (!response.ok) return null;
      const html = await response.text();
      for (const match of html.matchAll(/(?:href|data-url)=["']([^"']*\/product\/detail\?[^"']+)["']/gi)) {
        try {
          const productUrl = new URL(match[1].replace(/&amp;/g, '&'), url);
          if (/\.coway\.com$/i.test(productUrl.hostname)) discoveredProductUrls.add(productUrl.href);
        } catch (_) {}
      }
      const text = extractHtmlEvidence(html, 18000);
      return text ? { url, text } : null;
    } catch (_) { return null; }
  }));
  const productUrls = [...discoveredProductUrls].slice(0, 80);
  const productPages = await Promise.all(productUrls.map(async url => {
    try {
      const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
      if (!response.ok) return null;
      const html = await response.text();
      if (!/만원|10,?000원|프로모션|EVENT|렌탈료/i.test(html)) return null;
      const text = extractHtmlEvidence(html, 9000);
      return text ? { url, text } : null;
    } catch (_) { return null; }
  }));
  return [...pages.filter(Boolean), ...productPages.filter(Boolean)];
}

async function collectRetailerBenefits(target) {
  const read = async url => {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok || new URL(response.url).origin !== RETAILER_ORIGIN) throw new Error(`판매점 행사 원본을 읽지 못했습니다: ${url}`);
    return response.text();
  };
  const listing = await read(`${RETAILER_ORIGIN}/event.asp`);
  const campaign = [...listing.matchAll(/<a\b[^>]*href=["']([^"']*event_view\.asp\?idx=\d+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .filter(([, , body]) => /고객\s*감사|고객감사/.test(body))
    .map(([, href, body]) => ({
      url: new URL(href, RETAILER_ORIGIN).href,
      dates: body.match(/(\d{4})\.(\d{1,2})\.(\d{1,2})\s*~\s*(?:(\d{4})\.)?(\d{1,2})\.(\d{1,2})/)
    })).find(({ dates }) => {
      if (!dates) return false;
      const [, year, startMonth, startDay, endYear, endMonth, endDay] = dates;
      const start = +year * 10000 + +startMonth * 100 + +startDay;
      const finishYear = endYear ? +endYear : +year + Number(+endMonth < +startMonth);
      const end = finishYear * 10000 + +endMonth * 100 + +endDay;
      const bounds = monthBounds(target);
      return start <= bounds.end && end >= bounds.start;
    });
  if (!campaign || new URL(campaign.url).origin !== RETAILER_ORIGIN) return [];
  const [detailHtml, faqHtml] = await Promise.all([read(campaign.url), read(`${RETAILER_ORIGIN}/faq.asp`)]);
  const detail = detailHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const terms = detail.match(/비데는\s*(\d+)\s*년\s*[~～–-]\s*(\d+)\s*년\s*약정만/);
  const duration = detail.match(/비데는\s*(?:처음\s*)?(\d+)\s*개월\s*동안\s*렌탈료(?:가|를)\s*월\s*([\d,]+)\s*원/);
  if (!terms || !duration) throw new Error('판매점 고객감사 행사에서 비데 기간·렌탈료·약정을 대조하지 못했습니다.');
  const months = Number(duration[1]);
  const price = Number(duration[2].replace(/,/g, ''));
  const benefitRows = [...faqHtml.matchAll(/<li>\s*<strong>(\d+)\s*개월\s*월\s*(\d+)\s*만원\s*:<\/strong>\s*([^<]+)<\/li>/gi)];
  const namesRow = benefitRows.find(([, rowMonths, amount, products]) =>
      Number(rowMonths) === months && Number(amount) * 10000 === price && /비데/.test(products) &&
      new RegExp(`${terms[1]}년\\s*[~～–-]\\s*${terms[2]}년`).test(products));
  if (!namesRow) throw new Error('판매점 행사 상세와 FAQ에서 비데 대상 제품을 교차 확인하지 못했습니다.');
  const [, startYear, startMonth, startDay, endYear, endMonth, endDay] = campaign.dates;
  const formatDate = (year, month, day) => `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const orderStart = formatDate(startYear, startMonth, startDay);
  const orderEnd = formatDate(endYear || Number(startYear) + Number(+endMonth < +startMonth), endMonth, endDay);
  const condition = namesRow[3].split('(')[0];
  const productNames = condition.split(/[·,]/).map(name => name.trim()).filter(name => name.includes('비데'));
  if (!productNames.length) throw new Error('판매점 고객감사 행사에서 비데 제품명을 확인하지 못했습니다.');
  const buildBenefit = (category, names, models, durationMonths, promoPrice, contractYears = []) => ({
    category,
    productNames: names,
    models,
    matchCategory: false,
    exactProductNames: true,
    benefitType: 'monthly_price',
    benefitText: `판매점 고객감사 행사 · 처음 ${durationMonths}개월 월 렌탈료 ${promoPrice.toLocaleString('ko-KR')}원`,
    promoPrice,
    durationMonths,
    orderStart,
    orderEnd,
    contractYears,
    afterPriceText: '혜택 종료 후 제품별 정상 렌탈료 청구',
    conditions: [`신규 렌탈 주문 기간 ${orderStart} ~ ${orderEnd}`, '판매점 공지 기준 · 지정 모델·색상 및 재고는 주문 전 확인'],
    sourceUrl: campaign.url,
    retailerPromotion: true
  });
  const bidetYears = Array.from({ length: Number(terms[2]) - Number(terms[1]) + 1 }, (_, index) => Number(terms[1]) + index);
  const benefits = [buildBenefit('비데', productNames, [], months, price, bidetYears)];

  const mattressDuration = detail.match(/매트리스[·ㆍ\s]*프레임(?:은|\s*[—–-])\s*(?:처음\s*)?(\d+)\s*개월\s*(?:동안\s*)?렌탈료(?:가|를)?\s*월\s*([\d,]+)\s*원/);
  if (!mattressDuration) return benefits;
  const mattressMonths = Number(mattressDuration[1]);
  const mattressPrice = Number(mattressDuration[2].replace(/,/g, ''));
  const mattressRow = benefitRows.find(row =>
    Number(row[1]) === mattressMonths && Number(row[2]) * 10000 === mattressPrice &&
    /매트리스/.test(row[3]) && Math.abs(namesRow.index - row.index) < 1500);
  const mattressNames = mattressRow?.[3].split(',').find(group => group.includes('매트리스'))
    ?.trim().replace(/\s*매트리스\s*$/, '').split('·').map(name => `${name.trim()} 매트리스`) || [];
  if (!mattressNames.length) throw new Error('판매점 행사 상세와 FAQ에서 매트리스 대상 제품을 교차 확인하지 못했습니다.');

  const normalizeMattressName = name => String(name || '').replace(/\s/g, '')
    .replace(/^(?:코웨이|BEREX|비렉스|탑퍼교체)+/i, '').replace(/\([^)]*\)$/, '');
  const wantedNames = new Set(mattressNames.map(normalizeMattressName));
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'coway_all_products.json'), 'utf8'));
  const models = [...new Set(catalog.filter(item => wantedNames.has(normalizeMattressName(item.name)))
    .map(item => String(item.model || '').toUpperCase().replace(/_MEDIUM\(HARD\)$/, '')).filter(Boolean))];
  benefits.push(buildBenefit('매트리스', mattressNames, models, mattressMonths, mattressPrice));
  return benefits;
}

function mergeRetailerBenefits(data, benefits) {
  return {
    ...data,
    productBenefits: [...(data.productBenefits || []).filter(benefit => !benefit.retailerPromotion), ...benefits],
    sourceUrls: [...new Set([...(data.sourceUrls || []).filter(url => !String(url).startsWith(RETAILER_ORIGIN + '/')), ...benefits.map(benefit => benefit.sourceUrl)])]
  };
}

async function discoverOfficialCowayEvent(target) {
  const startingNo = getStartingEventNo();
  // 지난달 번호 주변만 조금 조회하면 같은 달에 먼저 등록된 행사나 번호가 크게
  // 증가한 행사를 놓칠 수 있다. 이전 30개부터 이후 100개까지 넓게 확인한다.
  const ids = new Set(Array.from({ length: 131 }, (_, index) => Math.max(1, startingNo - 30 + index)));
  const homepageIds = new Set();
  try {
    const response = await fetch('https://www.coway.com/', { signal: AbortSignal.timeout(15000) });
    if (response.ok) {
      for (const [, eventNo] of (await response.text()).matchAll(/\beventno=(\d+)/gi)) homepageIds.add(Number(eventNo));
    }
  } catch (_) {
    // 공식 홈페이지가 응답하지 않아도 행사 API 번호 범위는 조회한다.
  }
  const events = (await Promise.all([...new Set([...ids, ...homepageIds])].map(fetchCowayEvent))).filter(Boolean);
  const bounds = monthBounds(target);
  const active = events.filter(event => {
    const start = Number(event.start || 0);
    const end = Number(event.end || 99999999);
    return start <= bounds.end && end >= bounds.start;
  });
  await Promise.all(active.map(async event => {
    for (const url of event.detailUrls) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (!response.ok || !eventSourceKey(response.url)) continue;
        const text = extractHtmlEvidence(await response.text());
        if (!text) continue;
        event.evidenceText = [event.evidenceText, text].filter(Boolean).join('\n');
        break;
      } catch (_) {
        // 상세 링크 실패 시 원래 행사 이미지 또는 공식 프로모션관을 사용한다.
      }
    }
  }));
  const scored = active.map(event => {
    const text = `${event.title} ${event.templateTitles.join(' ')}`;
    let score = 0;
    if (/만원/.test(text)) score += 160;
    if (/렌탈료|렌탈/.test(text)) score += 90;
    if (/혜택전|프로모션|특별/.test(text)) score += 35;
    if (/정수기/.test(text)) score += 20;
    if (/비데/.test(text)) score += 20;
    if (/청정기|공기청정기/.test(text)) score += 20;
    if (/BEREX|비렉스|안마|매트리스|침대|프레임/.test(text)) score += 45;
    if (event.images.some(image => /^e_2_(?:pc|mb)$/i.test(image.type))) score += 30;
    return { ...event, score };
  }).sort((a, b) => b.score - a.score || b.eventNo - a.eventNo);
  if (!scored.length || scored[0].score < 100) throw new Error(`공식 API에서 ${target.year}년 ${target.month}월 렌탈 프로모션을 찾지 못했습니다.`);
  // 해당 월에 실제 진행 중인 행사는 대표 행사 외에도 모두 분석 대상으로 넘긴다.
  // 상품과 무관한 단순 콘텐츠도 AI가 공식 근거를 읽고 제외하도록 원문은 보존한다.
  const supporting = scored.slice(1);
  const tradeInTitle = /타사.*보상|보상판매/;
  const linkedTradeIn = events.find(event => homepageIds.has(event.eventNo) && tradeInTitle.test(event.title));
  const currentTradeInParent = linkedTradeIn && active.find(event => event.relatedEventNos.includes(linkedTradeIn.eventNo));
  const activeTradeIn = [scored[0], ...supporting].find(event => tradeInTitle.test(event.title));
  const tradeInSource = activeTradeIn || (currentTradeInParent ? linkedTradeIn : null);
  const tradeInTable = tradeInSource && extractTradeInProductTable(tradeInSource.mobileMarkup);
  if (tradeInTable) {
    tradeInSource.tradeInTable = tradeInTable;
    if (!activeTradeIn) {
      supporting.push({
        ...tradeInSource,
        start: currentTradeInParent.start,
        end: currentTradeInParent.end,
        evidenceText: `진행 중인 공식 행사 #${currentTradeInParent.eventNo}에 연결된 타사보상 상세 표입니다. 링크의 오래된 API 기간은 고객에게 표시하지 마세요.`
      });
    }
  }
  const needsTradeInSource = linkedTradeIn && !activeTradeIn && !tradeInTable;
  const packageEvent = supporting.find(event => /패키지|동시구매/.test(event.title) &&
    !event.evidenceText && event.images.length && event.images.every(image => /^b_1_/i.test(image.type)));
  if (needsTradeInSource || packageEvent) {
    // API에 유효한 상세 자료가 없으면 현재 공식 프로모션관의 원본을 판독한다.
    const url = 'https://promo.coway.com/';
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`공식 프로모션관을 읽지 못했습니다 (${response.status}).`);
    const html = await response.text();
    const imageUrls = [...new Set([...html.matchAll(/(?:src|href)=["']([^"']*\.(?:png|webp|jpe?g)(?:\?[^"']*)?)["']/gi)]
      .map(match => new URL(match[1], url))
      .filter(imageUrl => imageUrl.origin === new URL(url).origin)
      .map(imageUrl => imageUrl.href))];
    if (needsTradeInSource) {
      const tradeImages = imageUrls.filter(imageUrl => /tasa|trade[-_]?in/i.test(new URL(imageUrl).pathname));
      if (!tradeImages.length) throw new Error('현재 공식 프로모션관에서 타사보상 원본 이미지를 찾지 못했습니다.');
      supporting.push({
        ...linkedTradeIn,
        start: '공식 프로모션관 현재 게시',
        end: '주문 전 확인',
        evidenceText: '코웨이 메인에 타사보상이 현재 노출 중입니다. 행사 기간은 단정하지 말고 현재 프로모션관 원본의 할인 조건을 판독하세요.',
        images: tradeImages.map(imageUrl => ({ url: imageUrl })),
        inspectAllImages: true,
        evidenceSourceUrl: url
      });
    }
    if (packageEvent) {
      const packageImages = imageUrls.filter(imageUrl => /\/(?:package_sale|product_package_\d+)\./i.test(new URL(imageUrl).pathname));
      if (!packageImages.length) throw new Error('현재 공식 프로모션관에서 패키지 원본 이미지를 찾지 못했습니다.');
      packageEvent.images = packageImages.map(imageUrl => ({ url: imageUrl }));
      packageEvent.inspectAllImages = true;
      packageEvent.evidenceSourceUrl = url;
    }
  }
  return { primary: scored[0], supporting };
}

async function loadOfficialEventImage(event) {
  // 무료 멀티모달 API 입력량을 줄이기 위해 내용은 같고 폭이 작은 모바일 원본을 우선한다.
  const selected = event.images.find(image => /^e_2_mb$/i.test(image.type))
    || event.images.find(image => /^e_2_pc$/i.test(image.type))
    || event.images[0];
  if (!selected) return null;
  const response = await fetch(selected.url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) return null;
  const contentType = String(response.headers.get('content-type') || 'image/jpeg').split(';')[0];
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > 15 * 1024 * 1024) return null;
  return { inline_data: { mime_type: contentType, data: bytes.toString('base64') } };
}

async function loadOfficialEventImageChunks(event) {
  const selected = event.images.find(image => /^e_2_mb$/i.test(image.type))
    || event.images.find(image => /^e_2_pc$/i.test(image.type))
    || event.images[0];
  if (!selected) return { selected: null, chunks: [] };
  const response = await fetch(selected.url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) return { selected, chunks: [] };
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > 30 * 1024 * 1024) return { selected, chunks: [] };
  const scriptArgs = [path.join(HERE, 'split_event_image.py')];
  if (event.inspectAllImages) scriptArgs.push('--product-card');
  const split = spawnSync('python', scriptArgs, {
    input: bytes,
    encoding: 'utf8',
    maxBuffer: 80 * 1024 * 1024,
    timeout: 60000
  });
  if (split.status !== 0) throw new Error(`행사 이미지 분할 실패: ${String(split.stderr || '').slice(0, 300)}`);
  const parsed = JSON.parse(split.stdout);
  return {
    selected,
    sourceWidth: parsed.sourceWidth,
    sourceHeight: parsed.sourceHeight,
    chunks: (parsed.chunks || []).map((chunk, index) => ({
      index,
      top: chunk.top,
      bottom: chunk.bottom,
      inline: { inline_data: { mime_type: chunk.mime_type, data: chunk.data } }
    }))
  };
}

function extractText(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts || [];
  return parts.map(part => part.text || '').join('\n').trim();
}

function parseJson(text) {
  const cleaned = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Gemini 응답에서 JSON 객체를 찾지 못했습니다.');
  return JSON.parse(cleaned.slice(start, end + 1));
}

function validateEvent(data, target, { requireConfidence = true } = {}) {
  const errors = [];
  if (![1, 2].includes(Number(data?.schemaVersion))) errors.push('schemaVersion');
  if (Number(data?.year) !== target.year || Number(data?.month) !== target.month) errors.push('대상 연월');
  if (!String(data?.campaignTitle || '').trim()) errors.push('campaignTitle');
  if (!String(data?.bannerTitle || '').trim()) errors.push('bannerTitle');
  if (!Number.isInteger(Number(data?.promoPrice)) || Number(data.promoPrice) <= 0) errors.push('promoPrice');
  if (!Array.isArray(data?.eligibleCategories) || !data.eligibleCategories.length) errors.push('eligibleCategories');
  if (!Array.isArray(data?.benefitItems) || data.benefitItems.length < 2) errors.push('benefitItems');
  if (!Array.isArray(data?.notices) || data.notices.length < 2) errors.push('notices');
  if (Number(data?.schemaVersion) >= 2 && (!Array.isArray(data?.productBenefits) || !data.productBenefits.length)) errors.push('productBenefits');
  if (Number(data?.schemaVersion) >= 2 && !String(data?.eventPeriod || '').trim()) errors.push('eventPeriod');
  const officialUrls = Array.isArray(data?.sourceUrls)
    ? data.sourceUrls.filter(url => /^https:\/\/(?:[^/]+\.)?coway\.com\//i.test(String(url)))
    : [];
  if (!officialUrls.length) errors.push('코웨이 공식 sourceUrls');
  if (requireConfidence && !(Number(data?.confidence) >= 0.85 && Number(data?.confidence) <= 1)) errors.push('confidence 0.85~1');
  if (errors.length) throw new Error(`월간 이벤트 검증 실패: ${errors.join(', ')}`);
  return { ...data, sourceUrls: officialUrls };
}

function normalizeCategory(value) {
  const text = String(value || '').replace(/\s+/g, '');
  if (/비데/.test(text)) return '비데';
  if (/정수기/.test(text)) return '정수기';
  if (/공기청정|청정기/.test(text)) return '공기청정기';
  if (/안마|마사지|트리플체어/.test(text)) return '안마의자';
  if (/매트리스|침대|프레임/.test(text)) return '매트리스·프레임';
  return '';
}

function validateExtractedEvidence(evidence, officialEvents) {
  if (!evidence || !Array.isArray(evidence.claims)) throw new Error('공식 이미지 1차 판독 결과에 claims가 없습니다.');
  const validClaims = evidence.claims.filter(claim => claim && claim.category && claim.benefitText && claim.benefitType);
  const claims = validClaims.flatMap(claim => {
    if (!['monthly_price', 'monthly_discount', 'half_price'].includes(claim.benefitType)) return [claim];
    const categories = [...new Set(String(claim.category).split(/[/·,]/).map(normalizeCategory).filter(Boolean))];
    if (categories.length < 2 || claim.models?.length || claim.productNames?.some(name => !normalizeCategory(name))) return [claim];
    return categories.map(category => ({
      ...claim, category,
      productNames: (claim.productNames || []).filter(name => normalizeCategory(name) === category &&
        !/^(?:정수기|비데|공기청정기|청정기|안마의자|매트리스|프레임)$/.test(name.trim()))
    }));
  }).filter(claim => !(claim.category === '기타' && ['monthly_price', 'monthly_discount', 'half_price'].includes(claim.benefitType) &&
    !claim.models?.length && !claim.productNames?.length && validClaims.some(other =>
      other.eventNo === claim.eventNo && other.benefitType === claim.benefitType && normalizeCategory(other.category) &&
      Number(other.promoPrice) === Number(claim.promoPrice) && Number(other.durationMonths) === Number(claim.durationMonths))));
  const requiredCategories = new Set(
    officialEvents.flatMap(event => event.templateTitles).map(normalizeCategory).filter(Boolean)
  );
  const covered = new Set(claims.map(claim => normalizeCategory(claim.category)).filter(Boolean));
  const missing = [...requiredCategories].filter(category => !covered.has(category));
  if (missing.length) throw new Error(`공식 이미지 판독 누락 제품군: ${missing.join(', ')}`);
  if (!claims.length) throw new Error('공식 이미지에서 유효한 혜택 claim을 추출하지 못했습니다.');
  return {
    claims,
    categoryCoverage: Array.isArray(evidence.categoryCoverage) ? evidence.categoryCoverage.slice(0, 30) : [],
    unreadableAreas: Array.isArray(evidence.unreadableAreas) ? evidence.unreadableAreas.slice(0, 30) : []
  };
}

function normalizeEventModel(value) {
  return String(value || '').trim().toUpperCase().split('_')[0].replace(/[^A-Z0-9]/g, '');
}

function eventSourceKey(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !/(^|\.)coway\.com$/.test(url.hostname)) return '';
    return url.searchParams.get('eventno') || url.href;
  } catch (_) {
    return '';
  }
}

function attachKnownOrderDates(item, events) {
  const source = eventSourceKey(item.sourceUrl);
  const event = source && events.find(entry => eventSourceKey(entry.url) === source);
  const format = value => /^\d{8}$/.test(String(value || '')) ? String(value).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') : null;
  const orderStart = format(event?.start);
  const orderEnd = format(event?.end);
  return orderStart && orderEnd ? { ...item, orderStart, orderEnd } : item;
}

function validateBenefitCoverage(data, evidence, officialEvent) {
  const benefits = Array.isArray(data?.productBenefits) ? data.productBenefits : [];
  const promotions = Array.isArray(data?.additionalPromotions) ? data.additionalPromotions : [];
  const separateTypes = new Set(['water_purifier_trade_in', 'first_customer', 'package', 'card_installment', 'other']);
  const numericFields = ['promoPrice', 'discountAmount', 'totalDiscountAmount', 'discountRate', 'durationMonths'];
  const errors = [];
  const requiredCategories = new Set(officialEvent.templateTitles.map(normalizeCategory).filter(Boolean));
  for (const category of requiredCategories) {
    if (!benefits.some(item => normalizeCategory(item?.category) === category)) errors.push(`${category} 혜택 없음`);
  }
  for (const claim of evidence.claims) {
    const category = normalizeCategory(claim.category) || claim.category.trim();
    const source = eventSourceKey(claim.sourceUrl);
    const separate = separateTypes.has(claim.benefitType);
    const candidates = (separate ? promotions : benefits).filter(item =>
      (normalizeCategory(item.category) || String(item.category || '').trim()) === category &&
      (separate ? item.type : item.benefitType) === claim.benefitType &&
      source && eventSourceKey(item.sourceUrl) === source &&
      numericFields.every(field => !(Number(claim[field]) > 0) || Number(item[field]) === Number(claim[field])) &&
      (claim.contractYears || []).every(year => (item.contractYears || []).some(value => Number(value) === Number(year)))
    );
    const models = (claim.models || []).map(normalizeEventModel).filter(Boolean);
    const normalizeName = value => String(value || '').replace(/\s+/g, '').toLowerCase();
    const names = (claim.productNames || []).map(normalizeName).filter(Boolean);
    const missingModels = models.filter(model => !candidates.some(item => (item.models || []).map(normalizeEventModel).includes(model)));
    const missingNames = names.filter(name => !candidates.some(item =>
      (item.productNames || []).some(value => String(value).replace(/\s+/g, '').toLowerCase() === name)
    ));
    if (!candidates.length || missingModels.length || missingNames.length) {
      const details = numericFields.filter(field => Number(claim[field]) > 0).map(field => `${field}=${claim[field]}`);
      errors.push(`#${claim.eventNo} ${category} ${claim.benefitType}: ${[...details, ...missingModels, ...missingNames, claim.benefitText].join(' / ')}`);
    }
    if (Array.isArray(claim.conditions) && claim.conditions.length) {
      for (const item of candidates) {
        const itemModels = (item.models || []).map(normalizeEventModel).filter(Boolean);
        const itemNames = (item.productNames || []).map(normalizeName).filter(Boolean);
        const modelScopeMatches = !models.length || (itemModels.length && itemModels.every(model => models.includes(model)));
        const nameScopeMatches = !names.length || (itemNames.length && itemNames.every(name => names.includes(name)));
        if (modelScopeMatches && nameScopeMatches) {
          item.conditions = [...new Set([...(item.conditions || []), ...claim.conditions].filter(value => typeof value === 'string' && value.trim()))];
        }
      }
    }
  }
  if (errors.length) throw new Error(`월간 이벤트 완전성 검증 실패: ${[...new Set(errors)].join(', ')}`);
  return data;
}

function normalizeAnalyzedEvent(data, officialEvent, supportingEvents, target) {
  const templateText = officialEvent.templateTitles.join(' ');
  const derivedCategories = [];
  if (/정수기/.test(templateText)) derivedCategories.push('정수기');
  if (/청정기/.test(templateText)) derivedCategories.push('공기청정기');
  if (/비데/.test(templateText)) derivedCategories.push('비데');
  if (/BEREX|비렉스|안마/.test(templateText)) derivedCategories.push('안마의자');
  if (/BEREX|비렉스|매트리스|침대|프레임/.test(templateText)) derivedCategories.push('매트리스·프레임');
  const categoryAliases = { '청정기': '공기청정기', '공기 청정기': '공기청정기' };
  const categories = (Array.isArray(data.eligibleCategories) && data.eligibleCategories.length
    ? data.eligibleCategories : derivedCategories)
    .map(item => categoryAliases[String(item).trim()] || String(item).trim())
    .filter((item, index, list) => item && list.indexOf(item) === index);
  const benefitItems = Array.isArray(data.benefitItems) ? data.benefitItems.filter(Boolean).slice(0, 3) : [];
  const safeDefaults = [
    `${categories.join(' · ') || '행사 대상 제품'} 대상`,
    data.durationText || '제품별 혜택 기간 확인',
    '맞춤 상담으로 적용 조건 확인'
  ];
  for (const item of safeDefaults) {
    if (benefitItems.length >= 3) break;
    if (item && !benefitItems.includes(item)) benefitItems.push(item);
  }
  return {
    ...data,
    schemaVersion: 2,
    year: target.year,
    month: target.month,
    eligibleCategories: categories,
    benefitItems,
    bannerTitle: String(data.bannerTitle || '').replace(/무조건/g, '행사 대상'),
    bannerDescription: String(data.bannerDescription || '').replace(/무조건/g, '행사 대상'),
    lead: String(data.lead || '').replace(/무조건/g, '행사 대상'),
    productBenefits: (Array.isArray(data.productBenefits) ? data.productBenefits : [])
      .filter(item => item && item.category && item.benefitText)
      .map(item => ({
        ...item,
        matchCategory: item.matchCategory !== false && !item.models?.length && !item.productNames?.length
      })),
    additionalPromotions: (Array.isArray(data.additionalPromotions) ? data.additionalPromotions : []).filter(item => item && item.title && item.benefitText),
    contractDurationRules: (Array.isArray(data.contractDurationRules) ? data.contractDurationRules : []).filter(item => Number(item?.contractYears) > 0 && Number(item?.benefitMonths) > 0).slice(0, 10),
    exclusions: (Array.isArray(data.exclusions) ? data.exclusions : []).filter(Boolean).slice(0, 15),
    sourceUrls: [...new Set([officialEvent, ...supportingEvents].flatMap(event => [event.url, event.evidenceSourceUrl].filter(Boolean)))]
  };
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function archivePrevious(next) {
  if (!fs.existsSync(ACTIVE_PATH)) return;
  const previous = JSON.parse(fs.readFileSync(ACTIVE_PATH, 'utf8'));
  if (Number(previous.year) === Number(next.year) && Number(previous.month) === Number(next.month)) return;
  const archivePath = path.join(ROOT, 'events', 'archive', `${previous.year}-${String(previous.month).padStart(2, '0')}.json`);
  if (!fs.existsSync(archivePath)) writeJson(archivePath, previous);
}

async function readTradeInTable(event, settings) {
  const { badges, durationMonths, maximumAmount } = event.tradeInTable;
  const imageParts = await Promise.all(badges.map(async badge => {
    const response = await fetch(badge.url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`타사보상 공식 할인 배지 다운로드 실패 (${response.status})`);
    return { inline_data: { mime_type: 'image/png', data: Buffer.from(await response.arrayBuffer()).toString('base64') } };
  }));
  const prompt = `아래 코웨이 공식 할인 배지 이미지 ${badges.length}개를 첨부 순서대로 읽으세요. 각 이미지에 실제로 표시된 할인 금액을 원 단위 숫자로 변환해 {"amounts":[숫자]} JSON으로만 반환하세요.`;
  const cacheKey = crypto.createHash('sha256').update(JSON.stringify([prompt, ...imageParts])).digest('hex');
  const cachePath = path.join(EVIDENCE_CACHE_DIR, `${cacheKey}.json`);
  const result = fs.existsSync(cachePath)
    ? { text: fs.readFileSync(cachePath, 'utf8'), slot: 'cache', model: 'cached-trade-in-badges', attempts: [] }
    : await callGemini(prompt, settings, imageParts);
  const { amounts } = parseJson(result.text);
  if (!Array.isArray(amounts) || amounts.length !== badges.length ||
      !amounts.every(amount => Number.isInteger(amount) && amount > 0 && amount <= maximumAmount) ||
      Math.max(...amounts) !== maximumAmount) {
    throw new Error(`#${event.eventNo} 타사보상 배지 금액이 공식 모델 표의 최대 월 할인액과 일치하지 않습니다.`);
  }
  writeJson(cachePath, { amounts });
  const byModel = new Map();
  badges.forEach((badge, index) => {
    for (const model of badge.models) {
      const key = normalizeEventModel(model);
      const previous = byModel.get(key);
      if (previous && previous.amount !== amounts[index]) throw new Error(`타사보상 ${model} 공식 배지의 할인액이 서로 다릅니다.`);
      byModel.set(key, { model, amount: amounts[index] });
    }
  });
  const claims = [...new Set(amounts)].map(discountAmount => ({
    eventNo: event.eventNo,
    sourceUrl: event.url,
    category: '정수기',
    benefitType: 'water_purifier_trade_in',
    models: [...byModel.values()].filter(item => item.amount === discountAmount).map(item => item.model),
    durationMonths,
    discountAmount,
    totalDiscountAmount: discountAmount * durationMonths,
    benefitText: `첫 ${durationMonths}개월간 월 ${discountAmount.toLocaleString('ko-KR')}원 추가 할인`,
    conditions: ['타사 정수기 사용 고객의 대상 모델 신규 렌탈', '제품·관리방식별 최종 적용 조건은 주문 전 확인']
  }));
  return { result, parsed: { claims }, promotions: claims.map(claim => ({
    ...claim, title: '타사 정수기 보상 더블 할인', type: claim.benefitType
  })) };
}

let geminiKeyCursor = 0;
let lastGeminiImageSuccessAt = 0;

async function respectGeminiImageInterval() {
  if (!lastGeminiImageSuccessAt) return;
  let remaining = 65000 - (Date.now() - lastGeminiImageSuccessAt);
  while (remaining > 0) {
    const waitMs = Math.min(55000, remaining);
    console.log(`다음 이미지 조각 대기: ${Math.ceil(waitMs / 1000)}초`);
    await new Promise(resolve => setTimeout(resolve, waitMs));
    remaining = 65000 - (Date.now() - lastGeminiImageSuccessAt);
  }
}

async function callGemini(prompt, settings, imageParts = []) {
  const attempts = [];
  if (imageParts.length) await respectGeminiImageInterval();
  const orderedKeys = settings.keys.map((_, index) => settings.keys[(geminiKeyCursor + index) % settings.keys.length]);
  for (const { slot, key } of orderedKeys) {
    for (const model of settings.models) {
      for (let retry = 0; retry < 3; retry++) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 50000);
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
          const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: prompt }, ...imageParts.filter(Boolean)] }],
              generationConfig: { temperature: 0.1, responseMimeType: 'application/json' }
            })
          });
          const body = await response.json().catch(() => ({}));
          if (!response.ok) {
            const message = body?.error?.message || `HTTP ${response.status}`;
            attempts.push({
              slot,
              model,
              status: response.status,
              message: message.slice(0, 800),
              details: Array.isArray(body?.error?.details) ? body.error.details : []
            });
            const retryInfo = (body?.error?.details || []).find(item => item?.['@type'] === 'type.googleapis.com/google.rpc.RetryInfo');
            const retrySeconds = Number(String(retryInfo?.retryDelay || '').match(/\d+/)?.[0] || 0);
            const minuteTokenLimit = /input tokens per minute|free_tier_input_token_count/i.test(message);
            if (retry < 2 && response.status === 429 && minuteTokenLimit && retrySeconds > 0 && retrySeconds <= 65) {
              const waitSeconds = Math.min(59, retrySeconds + 2);
              console.log(`Gemini 분당 입력 한도 대기: ${waitSeconds}초 (key #${slot}, ${model})`);
              await new Promise(resolve => setTimeout(resolve, waitSeconds * 1000));
              continue;
            }
            break;
          }
          const text = extractText(body);
          if (text) {
            const usedIndex = settings.keys.findIndex(item => item.slot === slot);
            geminiKeyCursor = (usedIndex + 1) % settings.keys.length;
            if (imageParts.length) lastGeminiImageSuccessAt = Date.now();
            return { text, slot, model, attempts };
          }
          attempts.push({ slot, model, status: 200, message: '빈 응답' });
          break;
        } catch (error) {
          attempts.push({ slot, model, status: 0, message: error.name === 'AbortError' ? 'timeout' : String(error.message || error).slice(0, 160) });
          break;
        } finally {
          clearTimeout(timeout);
        }
      }
    }
  }
  const failure = new Error(`모든 Gemini 무료 키/모델 호출 실패 (${attempts.length}회)`);
  failure.attempts = attempts;
  throw failure;
}

async function diagnoseGeminiQuota(settings) {
  const crypto = await import('node:crypto');
  const uniqueKeys = new Set(settings.keys.map(item => item.key));
  console.log(JSON.stringify({
    configuredKeys: settings.keys.length,
    uniqueKeys: uniqueKeys.size,
    fingerprints: settings.keys.map(item => ({
      slot: item.slot,
      id: crypto.createHash('sha256').update(item.key).digest('hex').slice(0, 8)
    }))
  }, null, 2));
  const first = settings.keys[0];
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(settings.models[0])}:generateContent?key=${encodeURIComponent(first.key)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'OK' }] }],
      generationConfig: { maxOutputTokens: 2 }
    })
  });
  const body = await response.json().catch(() => ({}));
  console.log(JSON.stringify({
    testedSlot: first.slot,
    testedModel: settings.models[0],
    httpStatus: response.status,
    error: body?.error ? {
      code: body.error.code,
      status: body.error.status,
      message: body.error.message,
      details: body.error.details
    } : null
  }, null, 2));
}

async function main() {
  const target = targetMonth();
  if (refreshRetailer) {
    const active = JSON.parse(fs.readFileSync(ACTIVE_PATH, 'utf8'));
    validateEvent(active, target, { requireConfidence: false });
    const benefits = await collectRetailerBenefits(target);
    if (!benefits.length) throw new Error('이번 달 적용 가능한 판매점 보완 행사가 없습니다.');
    const updated = mergeRetailerBenefits(active, benefits);
    writeJson(publish ? ACTIVE_PATH : DRAFT_PATH, publish ? updated : { ...updated, status: 'draft' });
    console.log(JSON.stringify(benefits.map(({ productNames, models, promoPrice, durationMonths, contractYears }) => ({ productNames, models, promoPrice, durationMonths, contractYears }))));
    return;
  }
  if (validateOnly) {
    const active = JSON.parse(fs.readFileSync(ACTIVE_PATH, 'utf8'));
    validateEvent(active, { year: Number(active.year), month: Number(active.month) }, { requireConfidence: false });
    console.log(`VALID: ${active.year}-${String(active.month).padStart(2, '0')}`);
    return;
  }
  const settings = readGeminiSettings();
  if (diagnoseQuota) {
    await diagnoseGeminiQuota(settings);
    return;
  }
  console.log(`Gemini rotation ready: ${settings.keys.length} keys, ${settings.models.length} models`);
  const discovery = await discoverOfficialCowayEvent(target);
  const retailerBenefits = await collectRetailerBenefits(target);
  const officialEvent = discovery.primary;
  const supportingEvents = discovery.supporting;
  console.log(`Official event selected: #${officialEvent.eventNo} ${officialEvent.title}`);
  console.log(`Supporting events: ${supportingEvents.map(event => `#${event.eventNo}`).join(', ') || 'none'}`);
  const officialPageEvidence = await fetchOfficialPageEvidence();
  const evidenceEvents = [officialEvent, ...supportingEvents]
    .filter(event => event === officialEvent || /렌탈|만원|반값|할인|타사|보상|첫만남|패키지|카드|정수기|비데|청정기|BEREX|비렉스|안마|매트리스|침대|프레임/i.test(`${event.title} ${event.templateTitles.join(' ')}`));
  // 1차 호출은 원본 이미지의 표·작은 글씨·약정별 조건을 구조화한다.
  // 2차 호출은 이 판독 결과와 공식 웹페이지를 합쳐 고객용 이벤트 데이터를 만든다.
  // 무료 API의 순간 입력 토큰 한도를 넘지 않도록 긴 이미지를 분할한 뒤 한 조각씩 판독한다.
  // 판독 결과는 이미지 URL+조각 위치 기준으로 저장하여 같은 공식 이미지를 다시 호출하지 않는다.
  const evidenceRuns = [];
  const tradeInPromotions = [];
  for (const event of evidenceEvents) {
    if (event.tradeInTable) {
      const run = await readTradeInTable(event, settings);
      evidenceRuns.push(run);
      tradeInPromotions.push(...run.promotions);
      console.log(`#${event.eventNo} 공식 배지·모델 표 확인: ${run.promotions.flatMap(item => item.models).length}개 모델`);
      continue;
    }
    const batchEvents = [{ ...event, url: event.evidenceSourceUrl || event.url }];
    const images = event.inspectAllImages
      ? await Promise.all(event.images.map(image => loadOfficialEventImageChunks({ ...event, images: [image] })))
      : [await loadOfficialEventImageChunks(event)];
    if (images.some(image => !image.chunks.length && (image.selected || !event.evidenceText))) {
      throw new Error(`#${event.eventNo} 공식 행사 원본을 읽을 수 없습니다.`);
    }
    const prompt = buildEvidencePrompt(target, batchEvents);
    const allChunks = images.flatMap(image => image.chunks);
    const chunks = allChunks.length ? allChunks : [null];
    const eventClaims = [];
    const cacheWrites = [];
    for (const [index, chunk] of chunks.entries()) {
      const cacheKey = crypto.createHash('sha256')
        .update(prompt)
        .update(chunk?.inline.inline_data.data || '')
        .update(String(chunk?.top ?? 'text'))
        .digest('hex');
      const cachePath = path.join(EVIDENCE_CACHE_DIR, `${cacheKey}.json`);
      if (fs.existsSync(cachePath)) {
        const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
        evidenceRuns.push({ result: { slot: 'cache', model: 'cached-image-evidence', attempts: [] }, parsed: cached });
        eventClaims.push(...(cached.claims || []));
        continue;
      }
      const fragmentNote = chunk
        ? `\n현재 이미지는 #${event.eventNo} 공식 원본의 ${index + 1}/${chunks.length}번째 조각입니다. 조각 또는 공식 본문에서 실제로 읽히는 내용만 추출하세요.`
        : '\n공식 본문에서 확인되는 내용만 추출하세요.';
      const batchResult = await callGemini(prompt + fragmentNote, settings, chunk ? [chunk.inline] : []);
      const parsedChunk = parseJson(batchResult.text);
      if (!Array.isArray(parsedChunk?.claims)) throw new Error(`#${event.eventNo} 판독 결과에 claims가 없습니다.`);
      for (const claim of parsedChunk.claims) {
        claim.eventNo = event.eventNo;
        claim.sourceUrl = event.evidenceSourceUrl || event.url;
      }
      cacheWrites.push([cachePath, parsedChunk]);
      evidenceRuns.push({ result: batchResult, parsed: parsedChunk });
      eventClaims.push(...parsedChunk.claims);
    }
    const requiredTypes = [
      [/타사.*(?:정수기|가전).*보상|타사보상|보상판매/, 'water_purifier_trade_in'],
      [/첫만남/, 'first_customer'],
      [/패키지|동시구매/, 'package']
    ];
    const missing = requiredTypes.find(([pattern, type]) =>
      pattern.test(event.title) && !eventClaims.some(claim => claim.benefitType === type)
    );
    if (!eventClaims.length || missing) throw new Error(`#${event.eventNo} ${event.title} 공식 혜택 판독 누락`);
    const tradeClaims = eventClaims.filter(claim => claim.benefitType === 'water_purifier_trade_in');
    if (event.inspectAllImages && /타사.*보상|보상판매/.test(event.title) &&
      !tradeClaims.some(claim => Number(claim.discountAmount) > 0 && claim.models?.length)) {
      throw new Error(`#${event.eventNo} 현재 공식 프로모션관에서 타사보상 모델별 정액 할인을 확인하지 못했습니다.`);
    }
    if (tradeClaims.some(claim => Number(claim.discountAmount) > 0 && claim.models?.length &&
      !(Number(claim.durationMonths) > 0))) {
      throw new Error(`#${event.eventNo} 타사보상 정액 할인에 모델 또는 개월 수가 누락됐습니다.`);
    }
    for (const [cachePath, parsedChunk] of cacheWrites) writeJson(cachePath, parsedChunk);
  }
  if (!evidenceRuns.length) throw new Error(`공식 이벤트 원본 이미지를 불러오지 못했습니다.`);
  const mergedEvidence = {
    claims: evidenceRuns.flatMap(run => Array.isArray(run.parsed?.claims) ? run.parsed.claims : []),
    categoryCoverage: evidenceRuns.flatMap(run => Array.isArray(run.parsed?.categoryCoverage) ? run.parsed.categoryCoverage : []),
    unreadableAreas: evidenceRuns.flatMap(run => Array.isArray(run.parsed?.unreadableAreas) ? run.parsed.unreadableAreas : [])
  };
  const extractedEvidence = validateExtractedEvidence(mergedEvidence, evidenceEvents);
  const packagePromotions = extractedEvidence.claims.filter(claim => claim.benefitType === 'package').map(claim => attachKnownOrderDates({
    type: 'package', category: claim.category,
    title: evidenceEvents.find(event => event.eventNo === claim.eventNo)?.title || '패키지 혜택',
    benefitText: claim.benefitText,
    productNames: claim.productNames || [], models: claim.models || [],
    promoPrice: claim.promoPrice, discountAmount: claim.discountAmount, discountRate: claim.discountRate,
    totalDiscountAmount: claim.totalDiscountAmount, durationMonths: claim.durationMonths,
    combinationModels: Array.isArray(claim.combinationModels) ? claim.combinationModels : [],
    combinationConfirmed: claim.combinationConfirmed === true && Number(claim.discountRate) > 0 &&
      Array.isArray(claim.combinationModels) && claim.combinationModels.length >= 2 &&
      claim.combinationModels.every(model => normalizeEventModel(model)),
    contractYears: claim.contractYears || [], conditions: claim.conditions || [], sourceUrl: claim.sourceUrl
  }, evidenceEvents));
  const packageSources = new Set(packagePromotions.map(item => eventSourceKey(item.sourceUrl)));
  const prompt = buildPrompt(target, officialEvent, supportingEvents, officialPageEvidence, extractedEvidence);
  const validationAttempts = [];
  let result;
  let checked;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const previousError = validationAttempts.at(-1);
    const correction = previousError
      ? `\n이전 초안의 검증 실패: ${previousError}\n공식 근거를 다시 대조하여 이 누락을 모두 해결한 전체 JSON을 작성하세요.`
      : '';
    result = await callGemini(prompt + correction, settings);
    try {
      const parsed = normalizeAnalyzedEvent(parseJson(result.text), officialEvent, supportingEvents, target);
      parsed.additionalPromotions = [
        ...parsed.additionalPromotions.filter(item =>
          !(tradeInPromotions.length && item.type === 'water_purifier_trade_in') &&
          !(item.type === 'package' && packageSources.has(eventSourceKey(item.sourceUrl)))),
        ...tradeInPromotions,
        ...packagePromotions
      ];
      checked = validateBenefitCoverage(validateEvent(parsed, target), extractedEvidence, officialEvent);
      break;
    } catch (error) {
      validationAttempts.push(error.message);
      console.warn(`월간 이벤트 검증 ${attempt}/3: ${error.message}`);
    }
  }
  if (!checked) throw new Error(validationAttempts.at(-1));
  const finalized = {
    ...mergeRetailerBenefits(checked, retailerBenefits),
    schemaVersion: 2,
    status: publish ? 'active' : 'draft',
    analyzedAt: new Date().toISOString(),
    generatedBy: 'gemini-rotation-agent'
  };
  finalized.productBenefits = finalized.productBenefits.map(item => item.retailerPromotion ? item : attachKnownOrderDates(item, evidenceEvents));
  writeJson(DRAFT_PATH, finalized);
  writeJson(REPORT_PATH, {
    success: true,
    target,
    usedKeySlot: result.slot,
    usedModel: result.model,
    evidenceRuns: evidenceRuns.map(run => ({ keySlot: run.result.slot, model: run.result.model })),
    failedAttempts: [...evidenceRuns.flatMap(run => run.result.attempts), ...result.attempts],
    confidence: finalized.confidence,
    validationAttempts,
    extractedClaimCount: extractedEvidence.claims.length,
    categoryCoverage: extractedEvidence.categoryCoverage,
    unreadableAreas: extractedEvidence.unreadableAreas,
    sourceCoverage: [officialEvent, ...supportingEvents].map(event => ({
      eventNo: event.eventNo, title: event.title, url: event.url,
      status: evidenceEvents.includes(event) ? 'structured_evidence' : 'supporting_text'
    })),
    sourceUrls: finalized.sourceUrls,
    analyzedAt: finalized.analyzedAt
  });
  if (publish) {
    archivePrevious(finalized);
    writeJson(ACTIVE_PATH, finalized);
    console.log(`PUBLISHED: ${target.year}-${String(target.month).padStart(2, '0')} (${result.model}, key #${result.slot})`);
  } else {
    console.log(`DRAFTED: ${target.year}-${String(target.month).padStart(2, '0')} (${result.model}, key #${result.slot})`);
  }
}

main().catch(error => {
  writeJson(REPORT_PATH, {
    success: false,
    error: String(error.message || error),
    attempts: Array.isArray(error.attempts) ? error.attempts : [],
    failedAt: new Date().toISOString()
  });
  console.error(error.message || error);
  process.exitCode = 1;
});
