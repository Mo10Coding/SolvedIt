import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

type StackOwner = { display_name?: string; link?: string };
type StackQuestion = {
  question_id: number;
  title: string;
  link: string;
  score: number;
  accepted_answer_id?: number;
};
type StackAnswer = {
  answer_id: number;
  question_id: number;
  body: string;
  score: number;
  is_accepted?: boolean;
  share_link?: string;
  owner?: StackOwner;
};
type StackResponse<T> = { items?: T[]; error_message?: string };

const sitesByCategory: Record<string, string[]> = {
  All: ["lifehacks", "diy", "workplace", "superuser"],
  Technology: ["superuser", "webapps", "stackoverflow"],
  Education: ["academia", "english", "math"],
  Careers: ["workplace", "academia"],
  "Everyday life": ["lifehacks", "diy", "cooking", "travel"],
};
const siteNames: Record<string, string> = {
  academia: "Academia",
  cooking: "Seasoned Advice",
  diy: "Home Improvement",
  english: "English Language & Usage",
  lifehacks: "Lifehacks",
  math: "Mathematics",
  stackoverflow: "Stack Overflow",
  superuser: "Super User",
  travel: "Travel",
  webapps: "Web Applications",
  workplace: "Workplace",
};
const stopWords = new Set(["and", "are", "can", "for", "from", "how", "into", "that", "the", "their", "this", "was", "what", "when", "with", "you", "your"]);

function textFromHtml(html: string) {
  return html
    .replace(/<br\s*\/?>|<\/p>|<\/li>|<\/pre>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, value: string) => {
      if (value.startsWith("#x")) return String.fromCodePoint(parseInt(value.slice(2), 16));
      if (value.startsWith("#")) return String.fromCodePoint(Number(value.slice(1)));
      return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " } as Record<string, string>)[value.toLowerCase()] ?? entity;
    })
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchJson<T>(url: URL): Promise<StackResponse<T>> {
  const response = await fetch(url, { next: { revalidate: 600 } });
  if (!response.ok) throw new Error(`Stack Exchange returned ${response.status}`);
  return response.json() as Promise<StackResponse<T>>;
}

async function searchSite(site: string, query: string) {
  const searchUrl = new URL("https://api.stackexchange.com/2.3/search/advanced");
  searchUrl.search = new URLSearchParams({
    order: "desc",
    sort: "relevance",
    site,
    pagesize: "5",
    answers: "1",
    q: query,
  }).toString();

  const { items: questions = [] } = await fetchJson<StackQuestion>(searchUrl);
  if (!questions.length) return [];

  const ids = questions.map((question) => question.question_id).join(";");
  const answersUrl = new URL(`https://api.stackexchange.com/2.3/questions/${ids}/answers`);
  answersUrl.search = new URLSearchParams({ order: "desc", sort: "votes", site, pagesize: "2", filter: "withbody" }).toString();
  const { items: answers = [] } = await fetchJson<StackAnswer>(answersUrl);
  const byQuestion = new Map<number, StackAnswer[]>();
  for (const answer of answers) byQuestion.set(answer.question_id, [...(byQuestion.get(answer.question_id) ?? []), answer]);

  return questions.flatMap((question) => {
    const answer = (byQuestion.get(question.question_id) ?? []).sort((a, b) => Number(Boolean(b.is_accepted)) - Number(Boolean(a.is_accepted)) || b.score - a.score)[0];
    if (!answer) return [];
    const excerpt = textFromHtml(answer.body);
    if (!excerpt) return [];
    return [{
      id: `${site}-${answer.answer_id}`,
      title: question.title,
      excerpt: excerpt.length > 340 ? `${excerpt.slice(0, 337).trimEnd()}…` : excerpt,
      questionUrl: question.link,
      answerUrl: answer.share_link || `${question.link}#${answer.answer_id}`,
      site: siteNames[site] ?? site,
      author: answer.owner?.display_name || "Stack Exchange contributor",
      authorUrl: answer.owner?.link,
      score: answer.score,
      accepted: Boolean(answer.is_accepted),
    }];
  });
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("q")?.trim().slice(0, 140) ?? "";
  const category = request.nextUrl.searchParams.get("category") ?? "All";
  if (query.length < 3) return NextResponse.json({ results: [] });

  const sites = sitesByCategory[category] ?? sitesByCategory.All;
  const batches = await Promise.allSettled(sites.map((site) => searchSite(site, query)));
  const terms = query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((term) => term.length > 2 && !stopWords.has(term));
  const results = batches.flatMap((batch) => batch.status === "fulfilled" ? batch.value : [])
    .map((answer) => {
      const title = answer.title.toLowerCase(), excerpt = answer.excerpt.toLowerCase();
      const relevance = terms.reduce((total, term) => total + (title.includes(term) ? 3 : 0) + (excerpt.includes(term) ? 1 : 0), 0);
      return { answer, relevance };
    })
    .filter(({ relevance }) => relevance > 0)
    .sort((a, b) => b.relevance - a.relevance || Number(b.answer.accepted) - Number(a.answer.accepted) || b.answer.score - a.answer.score)
    .slice(0, 12)
    .map(({ answer }) => answer);
  return NextResponse.json({ results });
}
