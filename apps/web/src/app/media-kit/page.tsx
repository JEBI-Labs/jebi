import type { Metadata } from "next";
import Image from "next/image";
import { CopyButton } from "../_components/CopyButton";
import { Icon } from "../_components/ui/Icon";
import styles from "./media-kit.module.css";

const ABOUT = "JEBI turns GIWA transactions into shareable cards. Creators combine verified on-chain actions, publish a card link, and earn a share of eligible routed fees. People can run cards on the web or in the X timeline with the HEUNGBU Chrome extension. JEBI runs on the GIWA Sepolia testnet.";
const DOWNLOAD = "/media-kit/jebi-media-kit.zip";
const DESCRIPTION = "Official JEBI logos, product screenshots, and press copy for publications and partners.";

const LOGOS = [
  { title: "Light wordmark", filename: "jebi-lockup-dark.svg", width: 177, background: styles.ink },
  { title: "Dark wordmark", filename: "jebi-lockup.svg", width: 173, background: styles.cream },
  { title: "App mark", filename: "jebi-mark.svg", width: 64, background: styles.cream },
];

const PALETTE = [
  { name: "Ink", hex: "#17140F", swatch: styles.ink },
  { name: "Cream", hex: "#FBF7EE", swatch: styles.cream },
  { name: "Seed", hex: "#E0A339", swatch: styles.seed },
];

const SCREENSHOTS = [
  { title: "JEBI home", filename: "jebi-home.jpg", alt: "The JEBI home page with GIWA cards and a flying swallow" },
  { title: "Shareable card", filename: "jebi-card.jpg", alt: "A standalone card for minting a JEBI GOURD NFT" },
  { title: "Card composer", filename: "jebi-compose.jpg", alt: "The Compose screen for adding verified on-chain actions to a card" },
  { title: "Block performance", filename: "jebi-block-performance.jpg", alt: "The dashboard showing on-chain runs and routed activity by block" },
];

export const metadata: Metadata = {
  title: "Media kit",
  description: DESCRIPTION,
  alternates: { canonical: "/media-kit" },
  openGraph: {
    type: "website",
    siteName: "JEBI",
    title: "JEBI Media Kit",
    description: DESCRIPTION,
    url: "/media-kit",
    images: [{ url: "/media-kit/jebi-home.jpg", width: 2560, height: 1600, alt: SCREENSHOTS[0].alt }],
  },
};

export default function MediaKitPage() {
  return (
    <article className={`container-page page ${styles.kit}`}>
      <header className={styles.hero}>
        <div className={styles.intro}>
          <h1 className="h-display">Media kit</h1>
          <p className="lede mt-4">{DESCRIPTION}</p>
          <a className="btn btn-light mt-7" href={DOWNLOAD} download>
            <Icon name="download" /> Download media kit <span className={styles.format}>ZIP</span>
          </a>
        </div>
        <div className={styles.brandPlate}>
          <Image src="/logo/jebi-lockup-dark.svg" width={177} height={64} alt="JEBI" unoptimized />
        </div>
      </header>

      <section className={styles.section} aria-labelledby="media-about">
        <div className={styles.sectionHead}>
          <h2 id="media-about" className="h-section">About JEBI</h2>
          <CopyButton value={ABOUT} label="Copy description" toastTitle="Description copied" />
        </div>
        <p className={styles.description}>{ABOUT}</p>
      </section>

      <section className={styles.section} aria-labelledby="media-brand">
        <div className={styles.sectionHead}>
          <h2 id="media-brand" className="h-section">Brand assets</h2>
          <p className="label">SVG wordmarks and app mark</p>
        </div>
        <div className={`${styles.logos} reveal`} data-stagger="">
          {LOGOS.map((logo) => (
            <figure className={styles.asset} key={logo.filename}>
              <div className={`${styles.logoPreview} ${logo.background}`}>
                <Image src={`/logo/${logo.filename}`} width={logo.width} height={64} alt="" unoptimized />
              </div>
              <figcaption className={styles.caption}>
                <span>{logo.title}</span>
                <a className="btn btn-quiet btn-sm" href={`/logo/${logo.filename}`} download aria-label={`Download ${logo.title.toLowerCase()} as SVG`}>
                  <Icon name="download" /> SVG
                </a>
              </figcaption>
            </figure>
          ))}
        </div>
        <ul className={styles.palette} aria-label="Brand colors">
          {PALETTE.map((color) => (
            <li key={color.name}>
              <span className={`${styles.swatch} ${color.swatch}`} aria-hidden="true" />
              <span>{color.name}</span>
              <span className="num text-text-muted">{color.hex}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="media-screenshots">
        <div className={styles.sectionHead}>
          <h2 id="media-screenshots" className="h-section">Product screenshots</h2>
          <p className="label">GIWA Sepolia · 2560 × 1600</p>
        </div>
        <div className={`${styles.screenshots} reveal`} data-stagger="">
          {SCREENSHOTS.map((shot) => (
            <figure className={styles.asset} key={shot.filename}>
              <Image
                className={styles.screenshot}
                src={`/media-kit/${shot.filename}`}
                width={2560}
                height={1600}
                sizes="(min-width: 1440px) 660px, (min-width: 760px) 50vw, 100vw"
                alt={shot.alt}
              />
              <figcaption className={styles.caption}>
                <span>{shot.title}</span>
                <a className="btn btn-quiet btn-sm" href={`/media-kit/${shot.filename}`} download aria-label={`Download ${shot.title.toLowerCase()} screenshot as JPG`}>
                  <Icon name="download" /> JPG
                </a>
              </figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section className={`${styles.section} ${styles.contact}`} aria-labelledby="media-contact">
        <h2 id="media-contact" className="h-section">Press and partnerships</h2>
        <a className="btn btn-quiet" href="https://x.com/jebi_giwa" target="_blank" rel="noopener noreferrer">
          Contact JEBI on X
        </a>
      </section>
    </article>
  );
}
