import { Cinzel, Great_Vibes, Marcellus_SC, Pinyon_Script, Source_Sans_3 } from "next/font/google";

// The engagement card's fonts. next/font downloads them when the app is built and serves them from
// this site, so guests' browsers never contact Google.
export const engSans = Source_Sans_3({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--eng-sans", display: "swap" });
export const engCinzel = Cinzel({ subsets: ["latin"], weight: ["500", "600"], variable: "--eng-cinzel", display: "swap" });
export const engMarcellus = Marcellus_SC({ subsets: ["latin"], weight: "400", variable: "--eng-marcellus", display: "swap" });
export const engPinyon = Pinyon_Script({ subsets: ["latin"], weight: "400", variable: "--eng-pinyon", display: "swap" });
export const engVibes = Great_Vibes({ subsets: ["latin"], weight: "400", variable: "--eng-vibes", display: "swap" });

export const engagementFontVariables = [engSans, engCinzel, engMarcellus, engPinyon, engVibes].map((font) => font.variable).join(" ");
