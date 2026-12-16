// Agrisols Systems brand tokens for FarmDiary (colours taken from the Agrisols brand use set).
// Brand teal for actions, brand navy for text and hero cards, soft brand grey screens, white cards,
// and the logo's soil colours (amber, burnt orange) for warnings.
const COLORS = {
  // brand: teal (Agrovet POS / advisory teal)
  primary: "#0E7C7B",
  primaryLight: "#17A2A0",
  primaryMid: "#119090",
  primarySurface: "#DDF1F0",
  primaryText: "#064E4D",
  // ink: hero cards and active filter pills (brand navy)
  ink: "#1B2B4B",
  inkText: "#FFFFFF",
  inkMuted: "rgba(255,255,255,0.72)",
  inkLine: "rgba(255,255,255,0.16)",
  inkSoft: "rgba(255,255,255,0.09)",
  accentOnInk: "#45D6A0",
  dangerOnInk: "#FF9A90",
  // surfaces
  background: "#F2F3F5",
  cardBg: "#FFFFFF",
  muted: "#E8ECF0",
  border: "#D8DEE5",
  borderLight: "#E8ECF0",
  white: "#FFFFFF",
  black: "#000000",
  shadow: "#1B2B4B",
  // text
  text: "#1B2B4B",
  textSecondary: "#586579",
  textMuted: "#586579",
  // status
  amber: "#E09402",
  amberLight: "#FDF0D3",
  amberDark: "#8A5200",
  red: "#D73431",
  redLight: "#FFE7E4",
  green: "#0A7F4F",
  greenLight: "#DFF4EA",
  blue: "#0D7FA3",
  blueLight: "#DAF0F6",
  purple: "#6B3FA0",
  purpleLight: "#EEE5F8",
  teal: "#0E7C7B",
  tealLight: "#DDF1F0",
  orange: "#C5541A",
  orangeLight: "#FBE6DA",
  // logo leaf green, for small accents
  leaf: "#00B86A",
  soil: "#603316",
};

export default COLORS;

/** White card elevation: soft, wide shadow instead of a border. */
export const CARD_SHADOW = {
  shadowColor: "#1B2B4B",
  shadowOpacity: 0.07,
  shadowRadius: 16,
  shadowOffset: { width: 0, height: 6 },
  elevation: 2,
} as const;

/** Soft background + strong text pairs per cost category. */
export const CATEGORY_COLORS: Record<string, { bg: string; text: string }> = {
  "Pre-Planting": { bg: "#FDF0D3", text: "#8A5200" },
  "Inputs": { bg: "#DFF4EA", text: "#075A38" },
  "Labor": { bg: "#DAF0F6", text: "#0B5A74" },
  "Facilitation": { bg: "#EEE5F8", text: "#4F2C82" },
  "Logistics": { bg: "#DDF1F0", text: "#064E4D" },
  "Equipment": { bg: "#FBE6DA", text: "#8F3A0E" },
  "Community & Goodwill": { bg: "#FFE4EC", text: "#8A1F45" },
  "Overhead": { bg: "#E8ECF0", text: "#2B3A54" },
};
