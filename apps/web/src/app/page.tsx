import { HomeContent } from "./_components/landing/HomeContent";

// Static, re-rendered at most every 10 minutes: the commission terms (JEBI_FEE_BPS and the
// router's creatorShareBps, read on chain) follow the running server without a request per visit.
export const revalidate = 600;

export default function Home() {
  return <HomeContent />;
}
