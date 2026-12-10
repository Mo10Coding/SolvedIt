"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";

const categories = ["All", "Technology", "Education", "Careers", "Everyday life"] as const;
type Category = (typeof categories)[number];
type Profile = { display_name: string } | { display_name: string }[] | null;
type Feedback = { worked: boolean };
type Solution = { id: string; body: string; created_at: string; profiles: Profile; solution_feedback: Feedback[] };
type Problem = { id: string; title: string; body: string; category: Exclude<Category, "All">; created_at: string; profiles: Profile; solutions: Solution[] };
type ExternalAnswer = { id: string; title: string; excerpt: string; questionUrl: string; answerUrl: string; site: string; author: string; authorUrl?: string; score: number; accepted: boolean };

function authorName(profile: Profile) {
  if (!profile) return "Community member";
  return Array.isArray(profile) ? profile[0]?.display_name || "Community member" : profile.display_name;
}
function timeAgo(date: string) {
  const hours = Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 3600000));
  if (hours < 1) return "just now";
  if (hours < 24) return hours + "h ago";
  return Math.floor(hours / 24) + "d ago";
}
function score(solution: Solution) {
  const total = solution.solution_feedback?.length ?? 0;
  if (!total) return 0;
  const yes = solution.solution_feedback.filter((vote) => vote.worked).length;
  const z = 1.96, p = yes / total;
  return (p + z * z / (2 * total) - z * Math.sqrt((p * (1 - p) + z * z / (4 * total)) / total)) / (1 + z * z / total);
}

export default function Home() {
  const [problems, setProblems] = useState<Problem[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category>("All");
  const [externalAnswers, setExternalAnswers] = useState<ExternalAnswer[]>([]);
  const [externalLoading, setExternalLoading] = useState(false);
  const [externalError, setExternalError] = useState(false);
  const [user, setUser] = useState<{ id: string; email?: string } | null>(null);
  const [myVotes, setMyVotes] = useState<Record<string, boolean>>({});
  const [modal, setModal] = useState<"auth" | "problem" | "solution" | null>(null);
  const [authMode, setAuthMode] = useState<"signin" | "signup">("signup");
  const [activeProblem, setActiveProblem] = useState<Problem | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = async () => {
    if (!supabase) { setLoading(false); return; }
    setLoading(true);
    const { data, error } = await supabase.from("problems")
      .select("id,title,body,category,created_at,profiles(display_name),solutions(id,body,created_at,profiles(display_name),solution_feedback(worked))")
      .order("created_at", { ascending: false }).limit(100);
    if (error) setNotice("We couldn’t load the community feed. Please refresh and try again.");
    else setProblems((data ?? []) as unknown as Problem[]);
    setLoading(false);
  };

  useEffect(() => {
    void reload();
    const client = supabase;
    if (!client) return;
    void client.auth.getSession().then(({ data }) => setUser(data.session?.user ? { id: data.session.user.id, email: data.session.user.email } : null));
    const { data: listener } = client.auth.onAuthStateChange((_event, session) => {
      const nextUser = session?.user ? { id: session.user.id, email: session.user.email } : null;
      setUser(nextUser);
      if (nextUser) {
        void client.from("solution_feedback").select("solution_id,worked").eq("user_id", nextUser.id)
          .then(({ data }) => setMyVotes(Object.fromEntries((data ?? []).map((row) => [row.solution_id, row.worked]))));
      } else setMyVotes({});
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const search = query.trim();
    if (search.length < 3) {
      setExternalAnswers([]);
      setExternalLoading(false);
      setExternalError(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setExternalLoading(true);
      setExternalError(false);
      try {
        const params = new URLSearchParams({ q: search.slice(0, 140), category });
        const response = await fetch(`/api/answers?${params}`);
        if (!response.ok) throw new Error("External search failed");
        const result = await response.json() as { results?: ExternalAnswer[] };
        if (!cancelled) setExternalAnswers(result.results ?? []);
      } catch {
        if (!cancelled) { setExternalAnswers([]); setExternalError(true); }
      } finally {
        if (!cancelled) setExternalLoading(false);
      }
    }, 400);

    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [query, category]);

  const visibleProblems = useMemo(() => problems.filter((problem) => {
    const matchesCategory = category === "All" || problem.category === category;
    const search = query.trim().toLowerCase();
    const text = [problem.title, problem.body, problem.category, ...problem.solutions.map((solution) => solution.body)].join(" ").toLowerCase();
    return matchesCategory && (!search || text.includes(search));
  }), [problems, query, category]);

  const requireUser = () => {
    if (!supabase) { setNotice("This app needs its Supabase project settings before community actions can be enabled."); return false; }
    if (!user) { setAuthMode("signup"); setModal("auth"); return false; }
    return true;
  };

  const submitAuth = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase) return;
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "").trim(), password = String(form.get("password") ?? "");
    setBusy(true);
    const result = authMode === "signup"
      ? await supabase.auth.signUp({ email, password, options: { data: { display_name: String(form.get("name") ?? "").trim() } } })
      : await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (result.error) setNotice(result.error.message);
    else if (authMode === "signup" && !result.data.session) setNotice("Check your email to confirm your account, then sign in.");
    else { setModal(null); setNotice(authMode === "signup" ? "Your account is ready. Welcome to SolvedIt." : "You’re signed in."); }
  };

  const submitProblem = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase || !user) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    const { error } = await supabase.from("problems").insert({
      author_id: user.id, title: String(form.get("title") ?? "").trim(), body: String(form.get("body") ?? "").trim(),
      category: String(form.get("category") ?? "Everyday life"),
    });
    setBusy(false);
    if (error) setNotice(error.message);
    else { setModal(null); setNotice("Your problem is live. Someone may have been there too."); await reload(); }
  };

  const submitSolution = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!supabase || !user || !activeProblem) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    const { error } = await supabase.from("solutions").insert({
      problem_id: activeProblem.id, author_id: user.id, body: String(form.get("body") ?? "").trim(),
    });
    setBusy(false);
    if (error) setNotice(error.message);
    else { setModal(null); setNotice("Thanks for sharing what worked for you."); await reload(); }
  };

  const vote = async (solutionId: string, worked: boolean) => {
    if (!requireUser() || !supabase || !user) return;
    const { error } = await supabase.from("solution_feedback").upsert(
      { solution_id: solutionId, user_id: user.id, worked }, { onConflict: "solution_id,user_id" },
    );
    if (error) setNotice("Your response couldn’t be saved. Please try again.");
    else { setMyVotes((votes) => ({ ...votes, [solutionId]: worked })); setNotice("Your experience has been counted."); await reload(); }
  };
  const signOut = async () => { if (supabase) { await supabase.auth.signOut(); setNotice("You’re signed out."); } };

  return (
    <main>
      <header className="topbar">
        <a className="brand" href="#" aria-label="SolvedIt home"><span className="brand-mark"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="m7 16 6 6L26 9" /><circle cx="16" cy="16" r="14" /></svg></span><span>Solved<span className="brand-strong">It</span></span></a>
        <nav className="top-links" aria-label="Main navigation"><a href="#browse">Explore</a><a href="#how-it-works">How it works</a></nav>
        <div className="account-actions">{user ? <><span className="signed-in">{user.email?.split("@")[0]}</span><button className="button button-small button-quiet" onClick={signOut}>Sign out</button></> : <button className="button button-small button-quiet" onClick={() => { setAuthMode("signin"); setModal("auth"); }}>Sign in</button>}<button className="button button-small button-dark" onClick={() => requireUser() && setModal("problem")}>Share a problem <span aria-hidden="true">↗</span></button></div>
      </header>

      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow"><span className="live-dot" />REAL PEOPLE. PRACTICAL ANSWERS.</div>
          <h1>Someone has<br />solved it <em>before.</em></h1>
          <p className="hero-subtitle">Find answers already shared around the web, then see what worked for people like you.</p>
          <form className="search-box" onSubmit={(event) => { event.preventDefault(); document.getElementById("browse")?.scrollIntoView({ behavior: "smooth" }); }}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.4 4.4" /></svg>
            <input aria-label="Search problems and solutions" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="What problem are you trying to solve?" />
            <button className="search-submit" type="submit" aria-label="Search">Find answers <span>→</span></button>
          </form>
          <div className="hero-foot"><span>Start with what’s on your mind.</span><span className="hero-categories">Tech <i>·</i> School <i>·</i> Work <i>·</i> Life</span></div>
        </div>
        <div className="hero-art" aria-hidden="true"><div className="orbit orbit-one" /><div className="orbit orbit-two" /><div className="sun-disc"><span>✓</span></div>
          <div className="float-card card-one"><span className="card-check">✓</span><div><b>Actually worked</b><small>Real people confirmed it</small></div><span className="mini-avatar avatar-a">J</span></div>
          <div className="float-card card-two"><span className="quote-mark">“</span><div><b>Same here!</b><small>That fixed it for me too</small></div><span className="mini-avatar avatar-b">M</span></div><div className="art-caption">A little less figuring it out alone.</div></div>
      </section>

      <section className="proof-strip" id="how-it-works">
        <div className="proof-item"><span className="proof-number">{problems.length.toString().padStart(2, "0")}</span><span>problems shared<br /><small>by the community</small></span></div><div className="proof-divider" />
        <div className="proof-item"><span className="proof-number">{problems.reduce((sum, p) => sum + p.solutions.length, 0).toString().padStart(2, "0")}</span><span>first-hand solutions<br /><small>from people who’ve been there</small></span></div><div className="proof-divider" />
        <div className="proof-item proof-note"><span className="proof-star">✳</span><span>Helpful is measured by<br /><small>what worked, not what’s loudest.</small></span></div>
        <div className="how-pill"><span>01</span> Ask <b>→</b> <span>02</span> Share <b>→</b> <span>03</span> Solve</div>
      </section>

      <section className="browse-section" id="browse">
        <div className="section-heading"><div><div className="eyebrow section-eyebrow">THE COMMUNITY BOARD</div><h2>What are people <em>figuring out?</em></h2></div><button className="button button-outline" onClick={() => requireUser() && setModal("problem")}>Post a problem <span>＋</span></button></div>
        <div className="category-row"><div className="category-tabs" role="tablist" aria-label="Problem categories">{categories.map((item) => <button key={item} role="tab" aria-selected={category === item} className={"category-tab " + (category === item ? "selected" : "")} onClick={() => setCategory(item)}>{item}</button>)}</div><span className="feed-count">{visibleProblems.length} {visibleProblems.length === 1 ? "problem" : "problems"}</span></div>
        <div className="problem-list">
          {loading ? <div className="empty-state"><span className="loader" /><p>Finding the good stuff…</p></div> :
            visibleProblems.length === 0 ? <div className="empty-state"><div className="empty-icon">↗</div><h3>{query ? "No community matches yet." : "Be the first to ask."}</h3><p>{query ? "We’re also looking for existing answers from other communities below." : "The best answers start with a real question. Share what you’re working through."}</p><button className="button button-dark" onClick={() => requireUser() && setModal("problem")}>{query ? "Ask this question" : "Share the first problem"} <span>→</span></button></div> :
            visibleProblems.map((problem, index) => {
              const sortedSolutions = [...problem.solutions].sort((a, b) => score(b) - score(a));
              const badgeClass = "category-badge badge-" + problem.category.toLowerCase().replace(" ", "-");
              return <article className="problem-card" key={problem.id}>
                <div className="problem-index">{String(index + 1).padStart(2, "0")}</div><div className="problem-main">
                  <div className="problem-meta"><span className={badgeClass}>{problem.category}</span><span>{timeAgo(problem.created_at)}</span><span className="meta-dot">·</span><span>asked by {authorName(problem.profiles)}</span></div>
                  <h3>{problem.title}</h3><p className="problem-body">{problem.body}</p>
                  <div className="problem-actions"><button className="text-action" onClick={() => { setActiveProblem(problem); requireUser() && setModal("solution"); }}>Share what worked <span>↗</span></button><span className="solution-count"><span className="solution-glyph">✳</span> {problem.solutions.length} {problem.solutions.length === 1 ? "solution" : "solutions"}</span></div>
                  {sortedSolutions.length > 0 && <div className="solutions-block"><div className="solutions-label"><span>COMMUNITY EXPERIENCES</span><span>RANKED BY REPORTED RESULTS</span></div>
                    {sortedSolutions.map((solution, solutionIndex) => {
                      const votes = solution.solution_feedback ?? [], yes = votes.filter((vote) => vote.worked).length, no = votes.length - yes;
                      return <div className="solution-card" key={solution.id}><div className={"solution-rank " + (solutionIndex === 0 && votes.length ? "rank-top" : "")}>{solutionIndex === 0 && votes.length ? "✦" : String(solutionIndex + 1).padStart(2, "0")}</div>
                        <div className="solution-content"><p>{solution.body}</p><div className="solution-byline">Shared by {authorName(solution.profiles)} <span>·</span> {timeAgo(solution.created_at)}</div>
                          <div className="vote-row"><span className="vote-count">{yes} worked <i>·</i> {no} didn’t</span><span className="vote-prompt">{myVotes[solution.id] !== undefined ? "Your experience:" : "Did this work for you?"}</span>
                            <button className={"vote-button yes " + (myVotes[solution.id] === true ? "voted" : "")} onClick={() => vote(solution.id, true)} aria-label="Mark this solution as worked for me">✓ Worked</button>
                            <button className={"vote-button no " + (myVotes[solution.id] === false ? "voted" : "")} onClick={() => vote(solution.id, false)} aria-label="Mark this solution as didn't work for me">Didn't work</button></div>
                        </div></div>;
                    })}
                  </div>}
                </div><div className="problem-side"><span className="side-count">{problem.solutions.length.toString().padStart(2, "0")}</span><span>responses</span></div>
              </article>;
            })}
        </div>
        {query.trim().length >= 3 && <section className="external-section" aria-live="polite">
          <div className="external-heading"><div><div className="eyebrow section-eyebrow">EXISTING ANSWERS</div><h3>Found around the web</h3><p>Useful answers from people who’ve already solved something similar.</p></div><a className="button button-outline external-reddit" href={`https://www.reddit.com/search/?q=${encodeURIComponent(query.trim())}&type=posts`} target="_blank" rel="noreferrer">Search Reddit <span>↗</span></a></div>
          {externalLoading ? <div className="external-status"><span className="loader" />Searching Stack Exchange communities…</div> :
            externalError ? <p className="external-status">External search is temporarily unavailable. Try the Reddit search link above.</p> :
            externalAnswers.length === 0 ? <p className="external-status">No matching answered posts found. Try a shorter search or check Reddit.</p> :
            <div className="external-list">{externalAnswers.map((answer) => <article className="external-card" key={answer.id}>
              <div className="external-meta"><span>Stack Exchange · {answer.site}</span><span>{answer.accepted ? "Accepted answer" : "Community answer"} · {answer.score} votes</span></div>
              <h4><a href={answer.questionUrl} target="_blank" rel="noreferrer">{answer.title}</a></h4>
              <p className="external-excerpt">{answer.excerpt}</p>
              <div className="external-byline">By {answer.authorUrl ? <a href={answer.authorUrl} target="_blank" rel="noreferrer">{answer.author}</a> : answer.author} · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noreferrer">CC BY-SA</a> · <a className="external-read" href={answer.answerUrl} target="_blank" rel="noreferrer">Read the original answer ↗</a></div>
            </article>)}</div>}
          <p className="external-attribution">External answers come from the <a href="https://stackexchange.com" target="_blank" rel="noreferrer">Stack Exchange Network</a>; follow the source links for full context and licensing.</p>
        </section>}
      </section>
      <section className="closing-cta"><div className="closing-spark">✳</div><div><span className="eyebrow">YOUR EXPERIENCE COUNTS</span><h2>Someone’s looking for<br />what you already <em>know.</em></h2></div><button className="button button-light" onClick={() => requireUser() && setModal("problem")}>Share a problem <span>↗</span></button></section>
      <footer className="footer"><a className="brand footer-brand" href="#"><span className="brand-mark"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="m7 16 6 6L26 9" /><circle cx="16" cy="16" r="14" /></svg></span><span>Solved<span className="brand-strong">It</span></span></a><span>Someone has solved it before.</span><span className="footer-right">Built on shared experience <span>✳</span></span></footer>

      {notice && <div className="notice" role="status"><span>{notice}</span><button aria-label="Dismiss" onClick={() => setNotice("")}>×</button></div>}
      {modal && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setModal(null); }}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><button className="modal-close" aria-label="Close dialog" onClick={() => setModal(null)}>×</button>
        {modal === "auth" ? <>
          <span className="modal-kicker">JOIN THE COMMUNITY</span><h2 id="modal-title">{authMode === "signup" ? "Good questions bring us together." : "Welcome back."}</h2><p className="modal-intro">{authMode === "signup" ? "Make an account to ask, answer, and share what worked." : "Sign in to keep sharing what you know."}</p>
          <form className="modal-form" onSubmit={submitAuth}>{authMode === "signup" && <label>Your name<input name="name" autoComplete="name" minLength={2} maxLength={60} required placeholder="How should we call you?" /></label>}
            <label>Email address<input name="email" type="email" autoComplete="email" required maxLength={254} placeholder="you@example.com" /></label><label>Password<input name="password" type="password" autoComplete={authMode === "signup" ? "new-password" : "current-password"} minLength={8} maxLength={72} required placeholder="At least 8 characters" /></label>
            <button className="button button-dark modal-submit" disabled={busy}>{busy ? "One moment…" : authMode === "signup" ? "Create your account →" : "Sign in →"}</button></form>
          <p className="modal-switch">{authMode === "signup" ? "Already have an account?" : "New to SolvedIt?"} <button onClick={() => setAuthMode(authMode === "signup" ? "signin" : "signup")}>{authMode === "signup" ? "Sign in" : "Create an account"}</button></p>
        </> : modal === "problem" ? <>
          <span className="modal-kicker">START A CONVERSATION</span><h2 id="modal-title">What are you trying to solve?</h2><p className="modal-intro">A little context helps people share advice that fits your situation.</p>
          <form className="modal-form" onSubmit={submitProblem}><label>Give it a clear title<input name="title" minLength={8} maxLength={140} required placeholder="e.g. How do I stop procrastinating on homework?" /></label>
            <label>What’s going on?<textarea name="body" minLength={20} maxLength={4000} required rows={4} placeholder="Add the details you’d want someone to know…" /></label><label>Choose a topic<select name="category" defaultValue="Everyday life">{categories.filter((item) => item !== "All").map((item) => <option key={item}>{item}</option>)}</select></label>
            <button className="button button-dark modal-submit" disabled={busy}>{busy ? "Posting…" : "Post your problem →"}</button></form>
        </> : <>
          <span className="modal-kicker">SHARE YOUR EXPERIENCE</span><h2 id="modal-title">What worked for you?</h2><p className="modal-intro">A useful answer comes from what you actually tried. Your experience could help someone else.</p><div className="modal-context">{activeProblem?.title}</div>
          <form className="modal-form" onSubmit={submitSolution}><label>Your solution<textarea name="body" minLength={20} maxLength={4000} required rows={5} placeholder="What did you try? What happened?" /></label><button className="button button-dark modal-submit" disabled={busy}>{busy ? "Sharing…" : "Share what worked →"}</button></form>
        </>}
      </section></div>}
    </main>
  );
}
