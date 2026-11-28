import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { HeartHandshake, Building2, PlayCircle, ShieldCheck } from "lucide-react";
import { Wordmark } from "@/components/fallon/shared";
import { DemoBadge, Screen } from "@/components/app/kit";

const Opt = ({ to, icon, title, sub }: any) => (
  <motion.div whileHover={{ y: -3 }}><Link to={to} className="card row" style={{ gap: 14, textDecoration: "none", color: "inherit" }}>{icon}<div><h3 style={{ fontSize: 20 }}>{title}</h3><p className="small muted">{sub}</p></div></Link></motion.div>
);
export default function SignIn() {
  const enrolled = !!JSON.parse(localStorage.getItem("fallon.zara.app.v1") ?? "{}").enrollment;
  return (
    <div className="app-bg">
      <header className="app-top"><Wordmark /><DemoBadge /></header>
      <main className="app-col">
        <Screen eyebrow="Welcome" title="How are you using Fallon?" sub="No passwords. Women join with an invite code and a Care Key on their phone.">
          <Opt to={enrolled ? "/app" : "/app/join"} icon={<HeartHandshake size={28} color="var(--primary)" />} title={enrolled ? "Open my care" : "I have an invite code"} sub="Your care benefit, on this phone." />
          <Opt to="/sponsor" icon={<Building2 size={28} color="var(--primary)" />} title="I fund a care pool" sub="Sponsor console: pool, receipts, clinics, impact." />
          <Opt to="/demo" icon={<PlayCircle size={28} color="var(--primary)" />} title="Guided demo" sub="Zara's journey, step by step, on devnet." />
          <Opt to="/verify" icon={<ShieldCheck size={28} color="var(--primary)" />} title="Verify a receipt" sub="Anyone can check a payment." />
        </Screen>
      </main>
    </div>
  );
}
