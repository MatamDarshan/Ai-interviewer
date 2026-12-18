import { AppIcon, type IconName } from "./AppIcon";

const steps: { icon: IconName; title: string; body: string; note: string }[] = [
  { icon: "resume", title: "Bring your experience", body: "Upload your resume and review the projects, skills, and technologies extracted from it.", note: "01 / YOUR RESUME" },
  { icon: "practice", title: "Practise talking about it", body: "Answer technical questions that connect your projects with the role you’re preparing for.", note: "02 / YOUR INTERVIEW" },
  { icon: "spark", title: "Know what to work on", body: "Review your answers and interview feedback, then return with a clearer explanation.", note: "03 / YOUR PROGRESS" }
];

export function WelcomePanel({ signedIn, onStart, onPractice }: { signedIn: boolean; onStart: () => void; onPractice: () => void }) {
  return <div className="space-y-12 sm:space-y-16">
    <section className="welcome-hero relative grid items-center gap-10 overflow-hidden rounded-[2rem] border border-emerald-900/10 px-6 py-10 sm:px-10 sm:py-14 lg:grid-cols-[1.1fr_1fr] lg:gap-14 lg:px-14 lg:py-16" aria-labelledby="welcome-title">
      <div className="relative z-10">
        <p className="mb-5 inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-emerald-800"><span className="h-1.5 w-1.5 rounded-full bg-emerald-700" /> Built for interview preparation</p>
        <h2 id="welcome-title" className="max-w-xl text-[2.6rem] font-semibold leading-[1.12] tracking-[-0.045em] text-slate-900 sm:text-5xl lg:text-[3.6rem]">Your projects.<br />Your story.<br /><span className="text-emerald-800">Your next interview.</span></h2>
        <p className="mt-6 max-w-lg text-base leading-7 text-slate-600 sm:text-lg">You’ve built the projects. Now practise explaining them. Prepare for campus interviews with questions grounded in your resume and technologies.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <button onClick={onStart} className="primary-button">{signedIn ? "Go to my resume" : "Start with your resume"}<AppIcon name="arrow" /></button>
          <a href="#how-it-works" className="secondary-button bg-white/70">How it works</a>
        </div>
        <p className="mt-5 flex items-center gap-2 text-xs leading-5 text-slate-600"><AppIcon name="shield" className="h-4 w-4 shrink-0" /> Your experience is the starting point.</p>
      </div>
      <div className="practice-preview relative mx-auto w-full max-w-md" aria-label="Preparation journey: resume, projects and technologies, interview practice">
        <div className="absolute -right-3 -top-6 h-40 w-40 rounded-full border border-emerald-800/10" aria-hidden="true" />
        <div className="relative rounded-2xl border border-white bg-white p-6 shadow-[0_20px_70px_-35px_rgba(15,60,46,0.4)] sm:p-7">
          <div className="flex items-center justify-between border-b border-slate-100 pb-5"><div className="flex items-center gap-3"><span className="rounded-xl bg-emerald-50 p-3 text-emerald-800"><AppIcon name="resume" /></span><div><p className="text-sm font-semibold text-slate-900">Your preparation starts here</p><p className="mt-1 text-xs text-slate-500">A resume. A conversation. A clearer answer.</p></div></div></div>
          <div className="journey-track my-6 space-y-5">
            <div className="relative flex gap-4"><span className="journey-node">1</span><div><p className="text-sm font-semibold text-slate-800">Upload your resume</p><p className="mt-1 text-sm text-slate-500">PDF or DOCX</p></div></div>
            <div className="relative flex gap-4"><span className="journey-node">2</span><div><p className="text-sm font-semibold text-slate-800">Discover your interview topics</p><div className="mt-2 flex flex-wrap gap-2"><span className="topic-chip">Projects</span><span className="topic-chip">Technologies</span><span className="topic-chip">Skills</span></div></div></div>
            <div className="relative flex gap-4"><span className="journey-node">3</span><div><p className="text-sm font-semibold text-slate-800">Practise, reflect, improve</p><p className="mt-1 text-sm text-slate-500">Personalised questions & answer feedback</p></div></div>
          </div>
          <div className="flex items-start gap-3 rounded-xl bg-[#eff5f1] p-4 text-emerald-900"><AppIcon name="practice" className="mt-0.5 h-5 w-5 shrink-0" /><p className="text-sm leading-6">Turn what you’ve built into answers you can explain with confidence.</p></div>
        </div>
        <div className="relative mx-4 -mt-1 h-3 rounded-b-2xl border border-t-0 border-emerald-900/10 bg-white/60" aria-hidden="true" />
      </div>
    </section>
    <section id="how-it-works" aria-labelledby="how-title" className="scroll-mt-6">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4"><div><p className="eyebrow">A little practice goes a long way</p><h2 id="how-title" className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">Make your next answer a better one.</h2></div><button onClick={onPractice} className="inline-flex items-center gap-2 text-sm font-semibold text-emerald-800 hover:text-emerald-950">Explore interview practice<AppIcon name="arrow" className="h-4 w-4" /></button></div>
      <div className="grid gap-4 md:grid-cols-3">{steps.map((step) => <article key={step.title} className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-7"><div className="mb-7 flex items-center justify-between"><AppIcon name={step.icon} className="h-7 w-7 text-emerald-800" /><span className="text-[10px] font-bold tracking-[0.12em] text-slate-500">{step.note}</span></div><h3 className="text-lg font-semibold tracking-tight text-slate-900">{step.title}</h3><p className="mt-2 text-sm leading-6 text-slate-600">{step.body}</p></article>)}</div>
    </section>
  </div>;
}
