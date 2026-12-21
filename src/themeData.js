export const THEME_STORAGE_KEY = 'money-honey-theme-settings'
export const CUSTOM_THEME_STORAGE_KEY = 'money-honey-custom-themes'
const THEME_PRESET_VERSION = 2
const PINK_SUGAR_PRESET_VERSION = 3
const AFTER_HOURS_PRESET_VERSION = 4
const CABIN_PRESET_VERSION = 5
const DESERT_DARLING_PRESET_VERSION = 6
const ONE_MORE_CHAPTER_PRESET_VERSION = 7
const GROUNDED_PRESET_VERSION = 8
const MATERIAL_GIRL_PRESET_VERSION = 9
const AFTERNOON_SHADOWS_PRESET_VERSION = 10
const GOOD_VIBRATIONS_PRESET_VERSION = 11
const INDIGO_AFFAIR_PRESET_VERSION = 12
const CHERRY_COLA_PRESET_VERSION = 13
const LEGACY_FUNKY_POP_COLORS = {
  background: '#FFF09A',
  card: '#FFF9ED',
  accent: '#F33C9A',
  text: '#3E2140'
}
const LEGACY_PINK_SUGAR_COLORS = {
  background: '#F4A6CA',
  card: '#FBE2EF',
  accent: '#D9367D',
  text: '#4A1830'
}
const LEGACY_MIDNIGHT_COLORS = {
  background: '#171C24',
  card: '#2B333F',
  accent: '#8798B5',
  text: '#EEF2F4'
}
const LEGACY_CABIN_COLORS = {
  background: '#E8EEE7',
  card: '#FCFDFC',
  accent: '#52745B',
  text: '#24352A'
}
const LEGACY_DESERT_CACTUS_COLORS = {
  background: '#F4E3CF',
  card: '#FFF9F1',
  accent: '#B9684D',
  text: '#493326'
}
const LEGACY_BOOKSTORE_COLORS = {
  background: '#F2E8D5',
  card: '#FFF9EC',
  accent: '#8D5D3B',
  text: '#38271D'
}
const LEGACY_SAGE_STONE_COLORS = {
  background: '#E7E8DE',
  card: '#FFFDF5',
  accent: '#7D9270',
  text: '#354033'
}
const LEGACY_GLAM_COLORS = {
  background: '#F6EDF3',
  card: '#FFFFFF',
  accent: '#9A4E78',
  text: '#402638'
}
const LEGACY_MONSTERA_COLORS = {
  background: '#E7F0E7',
  card: '#FFFFFF',
  accent: '#3E7857',
  text: '#234331'
}
const LEGACY_RETRO_GROOVY_COLORS = {
  background: '#FFF0D7',
  card: '#FFF9EC',
  accent: '#D56B3D',
  text: '#4A2E3D'
}
const LEGACY_PREPPY_NAVY_COLORS = {
  background: '#EEF2F7',
  card: '#FFFFFF',
  accent: '#294C73',
  text: '#1E2C3B'
}
const LEGACY_CHERRY_COLA_COLORS = {
  background: '#F4E9E7',
  card: '#FFF9F7',
  accent: '#A53D45',
  text: '#402628'
}
export const FONT_STYLES = {
  classicSerif: {
    label: 'Classic Serif',
    family: "'Libre Baskerville', Georgia, 'Times New Roman', serif"
  },
  libreBaskerville: {
    label: 'Libre Baskerville',
    family: "'Libre Baskerville', Georgia, 'Times New Roman', serif"
  },
  modernSans: {
    label: 'Modern Sans',
    family: "Arial, 'Helvetica Neue', sans-serif"
  },
  elegant: {
    label: 'Elegant',
    family: "'Playfair Display', 'Palatino Linotype', Palatino, Georgia, serif"
  },
  playfairDisplay: {
    label: 'Playfair Display',
    family: "'Playfair Display', 'Palatino Linotype', Palatino, Georgia, serif"
  },
  greatVibes: {
    label: 'Great Vibes',
    family: "'Great Vibes', cursive"
  },
  berkshireSwash: {
    label: 'Berkshire Swash',
    family: "'Berkshire Swash', Georgia, serif"
  },
  imFellEnglish: {
    label: 'IM Fell English',
    family: "'IM Fell English', Georgia, serif"
  },
  rye: {
    label: 'Rye',
    family: "'Rye', Georgia, serif"
  },
  poiretOne: {
    label: 'Poiret One',
    family: "'Poiret One', Arial, sans-serif"
  },
  marcellus: {
    label: 'Marcellus',
    family: "'Marcellus', Georgia, serif"
  },
  shrikhand: {
    label: 'Shrikhand',
    family: "'Shrikhand', Arial, sans-serif"
  },
  amaticSc: {
    label: 'Amatic SC',
    family: "'Amatic SC', 'Trebuchet MS', sans-serif"
  },
  parisienne: {
    label: 'Parisienne',
    family: "'Parisienne', cursive"
  },
  retro: {
    label: 'Retro',
    family: "'Trebuchet MS', Arial, sans-serif"
  },
  breeSerif: { label: 'Bree Serif', family: "'Bree Serif', Georgia, serif" },
  poppins: { label: 'Poppins', family: "'Poppins', Arial, sans-serif" },
  outfit: { label: 'Outfit', family: "'Outfit', Arial, sans-serif" },
  fraunces: { label: 'Fraunces', family: "'Fraunces', Georgia, serif" },
  pacifico: { label: 'Pacifico', family: "'Pacifico', cursive" },
  montserrat: { label: 'Montserrat', family: "'Montserrat', Arial, sans-serif" },
  sora: { label: 'Sora', family: "'Sora', Arial, sans-serif" },
  dmSans: { label: 'DM Sans', family: "'DM Sans', Arial, sans-serif" },
  workSans: { label: 'Work Sans', family: "'Work Sans', Arial, sans-serif" },
  quicksand: { label: 'Quicksand', family: "'Quicksand', Arial, sans-serif" },
  josefinSans: { label: 'Josefin Sans', family: "'Josefin Sans', Arial, sans-serif" },
  nunito: { label: 'Nunito', family: "'Nunito', Arial, sans-serif" },
  crimsonText: { label: 'Crimson Text', family: "'Crimson Text', Georgia, serif" },
  cormorantGaramond: { label: 'Cormorant Garamond', family: "'Cormorant Garamond', Georgia, serif" },
  caveat: { label: 'Caveat', family: "'Caveat', cursive" },
  abrilFatface: { label: 'Abril Fatface', family: "'Abril Fatface', Georgia, serif" },
  dancingScript: { label: 'Dancing Script', family: "'Dancing Script', cursive" }
}

export const LINE_SPACING = {
  compact: 1.3,
  normal: 1.45,
  relaxed: 1.65
}

export const LINE_SPACING_LABELS = {
  compact: 'Compact',
  normal: 'Normal',
  relaxed: 'Relaxed'
}

export const THEME_STYLES = {
  'plain-jane': {
    shadow: '0 1px 3px rgba(0, 0, 0, 0.06)',
    cardBackground: '#FFFFFF',
    pattern: 'none',
    patternSize: 'auto',
    border: '#D2D5DA',
    cardBorder: '#D2D5DA',
    dividerColor: '#D2D5DA',
    clearedTransactionBackground: '#E5E7EB',
    unclearedTransactionBackground: '#FFFFFF',
    transactionIncomeText: '#1D6339',
    transactionPendingText: '#646970',
    secondaryText: '#646970',
    warningText: '#9B2C2C',
    buttonForeground: '#FFFFFF',
    statusText: '#24272C',
    separatorText: '#24272C',
    nav: '#FFFFFF',
    navActive: '#24272C',
    navInactive: '#646970',
    statusBar: '#F3F4F6'
  },
    'home-for-christmas': {
    shadow: '0 8px 22px rgba(0, 0, 0, 0.35)',
    cardBackground: '#192D25',
    pattern: 'url("/themes/home-for-christmas/secondary.webp")',
    homePattern: 'url("/themes/home-for-christmas/home.webp")',
    interiorPattern: 'url("/themes/home-for-christmas/secondary.webp")',
    previewHomePattern: 'url("/themes/home-for-christmas/home.webp")',
    patternSize: 'cover',
    border: '#B99A5D',
    cardBorder: '#8C754D',
    dividerColor: '#766344',
    clearedTransactionBackground: '#294539',
    unclearedTransactionBackground: '#252624',
    transactionIncomeText: '#B8D6AC',
    transactionExpenseText: '#F2ADAD',
    transactionPendingText: '#DCC18C',
    secondaryText: '#D5C7B3',
    warningText: '#F2ADAD',
    nav: '#192D25',
    navActive: '#DCC18C',
    navInactive: '#EFE6D7',
    statusBar: '#252624',
    statusText: '#EFE6D7',
    separatorText: '#EFE6D7',
    buttonText: '#192D25',
    buttonForeground: '#192D25'
  },
  'sweet-nothings': {
    shadow: '0 8px 22px rgba(33, 8, 15, 0.35)',
    cardBackground: '#4B2030',
    pattern: 'url("/themes/sweet-nothings/secondary.webp")',
    homePattern: 'url("/themes/sweet-nothings/home.webp")',
    interiorPattern: 'url("/themes/sweet-nothings/secondary.webp")',
    previewHomePattern: 'url("/themes/sweet-nothings/home.webp")',
    patternSize: 'cover',
    border: '#DA929F',
    cardBorder: '#AD6C7D',
    dividerColor: '#865160',
    clearedTransactionBackground: '#592939',
    unclearedTransactionBackground: '#4B2030',
    transactionIncomeText: '#C4E3B6',
    transactionExpenseText: '#FFB7C0',
    transactionPendingText: '#F3BE9F',
    secondaryText: '#E6BAC4',
    warningText: '#FFB7C0',
    nav: '#4B2030',
    navActive: '#F3AAB8',
    navInactive: '#FFF0D9',
    statusBar: '#2D1019',
    statusText: '#FFF0D9',
    separatorText: '#FFF0D9',
    buttonText: '#2D1019',
    buttonForeground: '#2D1019'
  },
  'american-summer': {
    shadow: '0 8px 22px rgba(16, 28, 42, 0.35)',
    cardBackground: '#233A52',
    pattern: 'url("/themes/american-summer/secondary.webp")',
    homePattern: 'url("/themes/american-summer/home.webp")',
    interiorPattern: 'url("/themes/american-summer/secondary.webp")',
    previewHomePattern: 'url("/themes/american-summer/home.webp")',
    patternSize: 'cover',
    border: '#C19A65',
    cardBorder: '#B5A48D',
    dividerColor: '#70859B',
    clearedTransactionBackground: '#3C5B76',
    unclearedTransactionBackground: '#233A52',
    transactionIncomeText: '#C4E3B6',
    transactionExpenseText: '#FFB4AB',
    transactionPendingText: '#F5CE9F',
    secondaryText: '#CCD9E4',
    warningText: '#FFB4AB',
    nav: '#18283F',
    navActive: '#FFB4AB',
    navInactive: '#F4E5CB',
    statusBar: '#18283F',
    statusText: '#F4E5CB',
    separatorText: '#F4E5CB',
    buttonText: '#F4E5CB',
    buttonForeground: '#F4E5CB'
  },
  'sweater-weather': {
    shadow: '0 8px 22px rgba(44, 28, 19, 0.35)',
    cardBackground: '#49362C',
    pattern: 'url("/themes/sweater-weather/secondary.webp")',
    homePattern: 'url("/themes/sweater-weather/home.webp")',
    interiorPattern: 'url("/themes/sweater-weather/secondary.webp")',
    previewHomePattern: 'url("/themes/sweater-weather/home.webp")',
    patternSize: 'cover',
    border: '#D3AB77',
    cardBorder: '#C39B67',
    dividerColor: '#A28269',
    clearedTransactionBackground: '#755440',
    unclearedTransactionBackground: '#49362C',
    transactionIncomeText: '#D4E8B9',
    transactionExpenseText: '#FFD0B8',
    transactionPendingText: '#FFD5A6',
    secondaryText: '#EED4B6',
    warningText: '#FFD0B8',
    nav: '#35271F',
    navActive: '#FFC28B',
    navInactive: '#FFF0D9',
    statusBar: '#35271F',
    statusText: '#FFF0D9',
    separatorText: '#FFF0D9',
    buttonText: '#FFF0D9',
    buttonForeground: '#FFF0D9'
  },
  'april-showers': {
    shadow: '0 8px 22px rgba(36, 45, 30, 0.24)',
    cardBackground: '#4D6041',
    pattern: 'url("/themes/april-showers/secondary.webp")',
    homePattern: 'url("/themes/april-showers/home.webp")',
    interiorPattern: 'url("/themes/april-showers/secondary.webp")',
    previewHomePattern: 'url("/themes/april-showers/home.webp")',
    patternSize: 'cover',
    border: '#E6CA70',
    cardBorder: '#E6CA70',
    dividerColor: '#A69A6B',
    clearedTransactionBackground: '#655577',
    unclearedTransactionBackground: '#4D6041',
    transactionIncomeText: '#DCEFC0',
    transactionExpenseText: '#F8F3E8',
    transactionPendingText: '#F0DDA6',
    secondaryText: '#F0EADB',
    warningText: '#FFD0D7',
    nav: '#9281AD',
    navActive: '#20221C',
    navInactive: '#231C30',
    statusBar: '#9281AD',
    statusText: '#231C30',
    separatorText: '#F8F3E8',
    buttonText: '#30202C',
    buttonForeground: '#30202C'
  },
  'witching-hour': {
    shadow: '0 8px 22px rgba(21, 14, 26, 0.35)',
    cardBackground: '#382A3C',
    pattern: 'url("/themes/witching-hour/secondary.webp")',
    homePattern: 'url("/themes/witching-hour/home.webp")',
    interiorPattern: 'url("/themes/witching-hour/secondary.webp")',
    previewHomePattern: 'url("/themes/witching-hour/home.webp")',
    patternSize: 'cover',
    border: '#C7A66E',
    cardBorder: '#BA9863',
    dividerColor: '#8E7682',
    clearedTransactionBackground: '#59465B',
    unclearedTransactionBackground: '#382A3C',
    transactionIncomeText: '#D4E8B9',
    transactionExpenseText: '#FFBDB6',
    transactionPendingText: '#FFD5A6',
    secondaryText: '#E5CBD5',
    warningText: '#FFBDB6',
    nav: '#211B24',
    navActive: '#FFBC81',
    navInactive: '#F7E8D4',
    statusBar: '#211B24',
    statusText: '#F7E8D4',
    separatorText: '#F7E8D4',
    buttonText: '#F7E8D4',
    buttonForeground: '#F7E8D4'
  },
  'honey-classic': {
    shadow: '0 8px 20px rgba(184, 115, 18, 0.12)',
    cardBackground: 'linear-gradient(145deg, #FFF5E3 0%, #F9E1B7 100%)',
    pattern: 'url("/themes/buzz-buzz/home-background.png")',
    homePattern: 'url("/themes/buzz-buzz/home-background.png")',
    interiorPattern: 'url("/themes/buzz-buzz/shared-background.png")',
    patternSize: 'cover',
    border: '#C99448',
    cardBorder: '#C99448',
    dividerColor: '#D8B77E',
    clearedTransactionBackground: '#F3D9A5',
    unclearedTransactionBackground: '#FFF0D6',
    transactionIncomeText: '#467044',
    transactionPendingText: '#946014',
    secondaryText: '#795B38',
    warningText: '#A33D2E',
    buttonForeground: '#482609',
    statusText: '#482609',
    separatorText: '#B87312',
    nav: '#593009',
    navActive: '#C88A20',
    navInactive: '#FFF0CD',
    statusBar: '#FFF1D6'
  },
  'funky-pop': {
    shadow: '0 6px 18px rgba(0, 0, 0, 0.34), 0 0 8px rgba(0, 229, 232, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.06)',
    cardBackground: 'linear-gradient(145deg, #2C173B 0%, #21112E 55%, #0E1B35 100%)',
    pattern: 'url("/themes/funky-pop/shared-background.png")',
    homePattern: 'url("/themes/funky-pop/home-background.png")',
    interiorPattern: 'url("/themes/funky-pop/shared-background.png")',
    patternSize: 'cover',
    border: 'rgba(0, 229, 232, 0.62)',
    cardBorder: 'rgba(255, 20, 147, 0.62)',
    dividerColor: 'rgba(0, 229, 232, 0.3)',
    clearedTransactionBackground: '#052C48',
    unclearedTransactionBackground: '#21112E',
    transactionIncomeText: '#8DEBC7',
    transactionPendingText: '#FFD166',
    secondaryText: '#D7BFD9',
    warningText: '#FF9B92',
    buttonForeground: '#080B20',
    statusText: '#FFF5FF',
    separatorText: '#00E5E8',
    nav: 'linear-gradient(145deg, #160D29 0%, #080B20 100%)',
    navActive: '#FF1493',
    navInactive: '#D7BFD9',
    statusBar: '#080B20',
    buttonText: '#080B20'
  },
  'pink-sugar': {
    shadow: '0 5px 14px rgba(133, 28, 60, 0.12)',
    cardBackground: 'linear-gradient(145deg, #FCE9ED 0%, #F8CDD5 100%)',
    pattern: 'url("/themes/pink-sugar/shared-background.png")',
    homePattern: 'url("/themes/pink-sugar/home-background.png")',
    interiorPattern: 'url("/themes/pink-sugar/shared-background.png")',
    patternSize: 'cover',
    border: '#C77586',
    cardBorder: '#C77586',
    dividerColor: '#DCA3AF',
    clearedTransactionBackground: '#F3B9C5',
    unclearedTransactionBackground: '#FCE9ED',
    transactionIncomeText: '#1D6339',
    transactionPendingText: '#851C3C',
    secondaryText: '#713246',
    warningText: '#851C3C',
    buttonForeground: '#35101C',
    statusText: '#851C3C',
    separatorText: '#851C3C',
    nav: '#FCE9ED',
    navActive: '#851C3C',
    navInactive: '#851C3C',
    statusBar: '#F8CDD5'
  },
  'moody-plum': {
    shadow: '0 10px 24px rgba(0, 0, 0, 0.24)',
    cardBackground: 'linear-gradient(145deg, #57213E 0%, #381424 55%, #28101F 100%)',
   pattern: 'linear-gradient(rgba(32, 13, 25, 0.02), rgba(32, 13, 25, 0.06)), url("/themes/moody-plum/damask-texture.webp")',
    previewHomePattern: 'url("/themes/moody-plum/home-floral.webp")',
    patternSize: '100% 100%, cover',
    cardBorder: 'rgba(211, 173, 118, 0.65)',
    dividerColor: 'rgba(211, 173, 118, 0.25)',
    clearedTransactionBackground: '#301522',
    unclearedTransactionBackground: '#57213E',
    transactionIncomeText: '#A7D5AA',
    transactionPendingText: '#F2CF7D',
    secondaryText: '#CBB2C0',
    warningText: '#FF9B92',
    nav: 'linear-gradient(145deg, #381424 0%, #200D19 100%)',
    navActive: '#D3AD76',
    navInactive: '#F5E9E5',
    statusBar: '#200D19',
    buttonText: '#F5E9E5'
  },
  midnight: {
    shadow: '0 8px 24px rgba(0, 0, 0, 0.28)',
    cardBackground: 'linear-gradient(145deg, #2C435E 0%, #14263D 55%, #060E1C 100%)',
    pattern: 'url("/themes/midnight/shared-background.png")',
    homePattern: 'url("/themes/midnight/home-background.png")',
    interiorPattern: 'url("/themes/midnight/shared-background.png")',
    patternSize: 'cover',
    border: 'rgba(165, 181, 245, 0.45)',
    cardBorder: 'rgba(196, 209, 229, 0.35)',
    dividerColor: 'rgba(196, 209, 229, 0.25)',
    clearedTransactionBackground: '#1D3850',
    unclearedTransactionBackground: '#14263D',
    transactionIncomeText: '#8DEBC7',
    transactionPendingText: '#C4D1E5',
    secondaryText: '#C4D1E5',
    warningText: '#FF9B92',
    buttonForeground: '#060E1C',
    statusText: '#F2F5FC',
    separatorText: '#C4D1E5',
    nav: '#060E1C',
    navActive: '#A5B5F5',
    navInactive: '#C4D1E5',
    statusBar: '#060E1C',
    buttonText: '#060E1C'
  },
  'forest-cabin': {
    shadow: '0 6px 18px rgba(24, 38, 25, 0.25)',
    cardBackground: 'linear-gradient(145deg, #F2E4C8 0%, #D9C5A0 100%)',
    pattern: 'url("/themes/forest-cabin/shared-background.png")',
    homePattern: 'url("/themes/forest-cabin/home-background.png")',
    interiorPattern: 'url("/themes/forest-cabin/shared-background.png")',
    patternSize: 'cover',
    border: '#79502E',
    cardBorder: '#9E7C52',
    dividerColor: '#B69B73',
    clearedTransactionBackground: '#E7EED9',
    unclearedTransactionBackground: '#FBF2DF',
    transactionIncomeText: '#35782C',
    transactionPendingText: '#79502E',
    secondaryText: '#60482E',
    warningText: '#8F302D',
    buttonForeground: '#292319',
    statusText: '#292319',
    separatorText: '#F2E4C8',
    nav: '#79502E',
    navActive: '#DDA34F',
    navInactive: '#F2E4C8',
    statusBar: '#182619',
    buttonText: '#292319'
  },
  bookstore: {
    shadow: '0 5px 16px rgba(73, 51, 41, 0.14)',
    cardBackground: 'linear-gradient(145deg, #F9E7D2 0%, #EED7C3 100%)',
    pattern: 'url("/themes/bookstore/shared-background.png")',
    homePattern: 'url("/themes/bookstore/home-background.png")',
    interiorPattern: 'url("/themes/bookstore/shared-background.png")',
    patternSize: 'cover',
    border: '#CFB59D',
    cardBorder: '#CFB59D',
    dividerColor: '#702D3B',
    clearedTransactionBackground: '#D4DDC2',
    unclearedTransactionBackground: '#F9E7D2',
    transactionIncomeText: '#1D6339',
    transactionPendingText: '#705747',
    secondaryText: '#705747',
    warningText: '#9B2C2C',
    buttonForeground: '#F9E7D2',
    statusText: '#493329',
    separatorText: '#F9E7D2',
    nav: '#702D3B',
    navActive: '#626B45',
    navInactive: '#F9E7D2',
    statusBar: '#F9E7D2',
    buttonText: '#493329'
  },
  'desert-cactus': {
    shadow: '0 6px 18px rgba(63, 91, 75, 0.14)',
    pattern: 'url("/themes/desert-cactus/shared-background.png")',
    homePattern: 'url("/themes/desert-cactus/home-background.png")',
    interiorPattern: 'url("/themes/desert-cactus/shared-background.png")',
    patternSize: 'cover',
    cardBackground: 'linear-gradient(145deg, #FFF1E2 0%, #F6DDCA 100%)',
    border: '#F6DDCA',
    cardBorder: '#F6DDCA',
    dividerColor: '#C7696C',
    clearedTransactionBackground: 'rgba(141, 166, 142, 0.2)',
    unclearedTransactionBackground: '#FFF1E2',
    transactionIncomeText: '#1D6339',
    transactionPendingText: '#392D26',
    secondaryText: '#68564A',
    warningText: '#9B2C2C',
    buttonForeground: '#FFFFFF',
    statusText: '#392D26',
    separatorText: '#392D26',
    nav: '#3F5B4B',
    navActive: '#3F5B4B',
    navInactive: '#FFF1E2',
    statusBar: '#F4C2B9'
  },
  'sage-stone': {
    shadow: '0 5px 16px rgba(48, 60, 52, 0.12)',
    cardBackground: 'linear-gradient(145deg, #F3ECDD 0%, #E3DCCB 100%)',
    pattern: 'url("/themes/sage-stone/shared-background.png")',
    homePattern: 'url("/themes/sage-stone/home-background.png")',
    previewHomePattern: 'url("/themes/sage-stone/preview-background.png")',
    interiorPattern: 'url("/themes/sage-stone/shared-background.png")',
    patternSize: 'cover',
    border: '#C3C2AE',
    cardBorder: '#C3C2AE',
    dividerColor: '#C3C2AE',
    clearedTransactionBackground: '#D2DDC4',
    unclearedTransactionBackground: '#F3ECDD',
    transactionIncomeText: '#28623B',
    transactionPendingText: '#53604D',
    secondaryText: '#53604D',
    warningText: '#A52D38',
    buttonForeground: '#F3ECDD',
    statusText: '#303C34',
    separatorText: '#303C34',
    nav: '#34452E',
    navActive: '#34452E',
    navInactive: '#F3ECDD',
    statusBar: '#B4BDA5',
    buttonText: '#F3ECDD'
  },
  pink: {
    shadow: '0 7px 18px rgba(216, 79, 139, 0.16)',
    pattern: 'radial-gradient(circle at 50% 100%, rgba(216, 79, 139, 0.1) 0 18px, transparent 19px), radial-gradient(circle at 0 0, rgba(248, 174, 202, 0.14) 0 14px, transparent 15px)',
    patternSize: '54px 34px, 58px 44px',
    nav: '#8E315E',
    buttonText: '#FFFFFF'
  },
  sage: {
    shadow: '0 6px 16px rgba(48, 64, 53, 0.12)',
    pattern: 'linear-gradient(72deg, transparent 0 44%, rgba(113, 139, 107, 0.09) 45% 48%, transparent 49% 100%), radial-gradient(ellipse at 80% 20%, rgba(176, 196, 163, 0.12) 0 14px, transparent 15px)',
    patternSize: '42px 48px, 72px 58px',
    nav: '#4E634B',
    buttonText: '#FFFFFF'
  },
  glam: {
    shadow: '0 5px 16px rgba(57, 36, 27, 0.16)',
    cardBackground: 'linear-gradient(145deg, #F8E8D8 0%, #E8CEB6 100%)',
    pattern: 'url("/themes/glam/shared-background.png")',
    homePattern: 'url("/themes/glam/home-background.png")',
    previewHomePattern: 'url("/themes/glam/shared-background.png")',
    interiorPattern: 'url("/themes/glam/shared-background.png")',
    patternSize: 'cover',
    border: '#B48A62',
    cardBorder: '#B48A62',
    dividerColor: '#B48A62',
    clearedTransactionBackground: '#D4DDC2',
    unclearedTransactionBackground: '#F8E8D8',
    transactionIncomeText: '#28623B',
    transactionPendingText: '#795047',
    secondaryText: '#795047',
    warningText: '#A52D38',
    buttonForeground: '#39241B',
    statusText: '#2C201C',
    separatorText: '#F8E8D8',
    nav: '#39241B',
    navActive: '#C69A4B',
    navInactive: '#F8E8D8',
    statusBar: '#39241B',
    buttonText: '#39241B'
  },
    monstera: {
    shadow: '0 5px 16px rgba(52, 73, 42, 0.14)',
    cardBackground: 'linear-gradient(145deg, #EDE4CF 0%, #D5C4A5 100%)',
    pattern: 'url("/themes/monstera/shared-background.png")',
    homePattern: 'url("/themes/monstera/home-background.png")',
    interiorPattern: 'url("/themes/monstera/shared-background.png")',
    previewHomePattern: 'url("/themes/monstera/shared-background.png")',
    patternSize: 'cover',
    border: '#B89A64',
    cardBorder: '#B89A64',
    dividerColor: '#A6AD79',
    clearedTransactionBackground: '#CBD5B4',
    unclearedTransactionBackground: '#EDE4CF',
    transactionIncomeText: '#28623B',
    transactionPendingText: '#62583F',
    secondaryText: '#62583F',
    warningText: '#A52D38',
    buttonForeground: '#FFF8E8',
    statusText: '#38382C',
    separatorText: '#FFF8E8',
    nav: '#34492A',
    navActive: '#A6AD79',
    navInactive: '#EDE4CF',
    statusBar: '#D5C4A5',
    buttonText: '#FFF8E8'
  },
    'retro-groovy': {
    shadow: '0 5px 16px rgba(88, 43, 24, 0.16)',
    cardBackground: 'linear-gradient(145deg, #FFF3D8 0%, #FCE8BD 100%)',
    pattern: 'url("/themes/retro-groovy/shared-background.png")',
    homePattern: 'url("/themes/retro-groovy/home-background.png")',
    interiorPattern: 'url("/themes/retro-groovy/shared-background.png")',
    previewHomePattern: 'url("/themes/retro-groovy/shared-background.png")',
    patternSize: 'cover',
    border: '#D69A4C',
    cardBorder: '#D69A4C',
    dividerColor: '#D69A4C',
    clearedTransactionBackground: '#D7DFB5',
    unclearedTransactionBackground: '#FFF3D8',
    transactionIncomeText: '#38632D',
    transactionPendingText: '#795039',
    secondaryText: '#795039',
    warningText: '#A52D38',
    buttonForeground: '#FFF3D8',
    statusText: '#582B18',
    separatorText: '#FFF3D8',
    nav: '#582B18',
    navActive: '#E8A52B',
    navInactive: '#FCE8BD',
    statusBar: '#582B18',
    buttonText: '#FFF3D8'
  },
   'modern-minimal': {
    shadow: '0 8px 22px rgba(0, 0, 0, 0.35)',
    cardBackground: '#213D36',
    pattern: 'url("/themes/side-b/secondary.png")',
    homePattern: 'url("/themes/side-b/home.png")',
    interiorPattern: 'url("/themes/side-b/secondary.png")',
    previewHomePattern: 'url("/themes/side-b/home.png")',
    patternSize: 'cover',
    border: '#9C713F',
    cardBorder: '#9C713F',
    dividerColor: '#826447',
    clearedTransactionBackground: '#23443C',
    unclearedTransactionBackground: '#504031',
    transactionIncomeText: '#B9D8A6',
    transactionExpenseText: '#FFAFA1',
    transactionPendingText: '#E2A64E',
    secondaryText: '#D1BDA2',
    nav: '#38251C',
    navActive: '#E2A64E',
    navInactive: '#F2E1C8',
    statusBar: '#103B36',
    buttonText: '#241B14',
    buttonForeground: '#241B14'
  },
    'preppy-navy': {
    shadow: '0 5px 16px rgba(11, 27, 61, 0.22)',
    cardBackground: 'linear-gradient(145deg, #F7F4EC 0%, #E8E3D8 100%)',
    pattern: 'url("/themes/preppy-navy/shared-background.png")',
    homePattern: 'url("/themes/preppy-navy/home-background.png")',
    interiorPattern: 'url("/themes/preppy-navy/shared-background.png")',
    previewHomePattern: 'url("/themes/preppy-navy/shared-background.png")',
    patternSize: 'cover',
    border: '#C2A569',
    cardBorder: '#C2A569',
    dividerColor: '#2F4C7A',
    clearedTransactionBackground: '#D5E0ED',
    unclearedTransactionBackground: '#F7F4EC',
    transactionIncomeText: '#28623B',
    transactionPendingText: '#465B78',
    secondaryText: '#465B78',
    warningText: '#A52D38',
    buttonForeground: '#0B1B3D',
    statusText: '#0B1B3D',
    separatorText: '#F7F4EC',
    nav: '#0B1B3D',
    navActive: '#C2A569',
    navInactive: '#F7F4EC',
    statusBar: '#080F26',
    buttonText: '#0B1B3D'
  },
   'coastal-clean': {
    shadow: '0 8px 22px rgba(73, 60, 48, 0.20)',
    cardBackground: '#F0E5D5',
    pattern: 'url("/themes/saltwater-soul/secondary.png")',
    homePattern: 'url("/themes/saltwater-soul/home.png")',
    interiorPattern: 'url("/themes/saltwater-soul/secondary.png")',
    previewHomePattern: 'url("/themes/saltwater-soul/home.png")',
    patternSize: 'cover',
    border: '#B6A28A',
    cardBorder: '#C9B8A2',
    dividerColor: '#C9B8A2',
    clearedTransactionBackground: '#DFE8E3',
    unclearedTransactionBackground: '#F0E5D5',
    transactionIncomeText: '#35654E',
    transactionExpenseText: '#913E36',
    transactionPendingText: '#765638',
    secondaryText: '#69594A',
    nav: '#405E68',
    navActive: '#FFFFFF',
    navInactive: '#DFE8E3',
    statusBar: '#D4BD9F',
    buttonText: '#FFFFFF',
    buttonForeground: '#FFFFFF'
  },
  'sunflower-farmhouse': {
    shadow: '0 6px 18px rgba(0, 0, 0, 0.35)',
    cardBackground: '#163C32',
    pattern: 'url("/themes/the-gatsby/secondary.png")',
    homePattern: 'url("/themes/the-gatsby/home.png")',
    interiorPattern: 'url("/themes/the-gatsby/secondary.png")',
    previewHomePattern: 'url("/themes/the-gatsby/home.png")',
    patternSize: 'cover',
    border: '#A88650',
    cardBorder: '#A88650',
    dividerColor: '#806B48',
    clearedTransactionBackground: '#245447',
    unclearedTransactionBackground: '#163C32',
    transactionIncomeText: '#A8E0BE',
    transactionPendingText: '#E5C58A',
    secondaryText: '#DDD0B5',
    warningText: '#FFB4AC',
    buttonForeground: '#101C18',
    statusText: '#F8EBD6',
    separatorText: '#F8EBD6',
    nav: '#101C18',
    navActive: '#D4AF71',
    navInactive: '#F8EBD6',
    statusBar: '#101C18',
    buttonText: '#101C18'
  },
  'lavender-garden': {
  shadow: '0 7px 18px rgba(81, 38, 95, 0.18)',
  cardBackground: 'linear-gradient(145deg, #F3E5F5 0%, #E5CDEB 100%)',
  pattern: 'url("/themes/lavender-lemonade/lavender-lemonade-interior.png")',
  homePattern: 'url("/themes/lavender-lemonade/lavender-lemonade-home.png")',
  previewHomePattern: 'url("/themes/lavender-lemonade/lavender-lemonade-home.png")',
  interiorPattern: 'url("/themes/lavender-lemonade/lavender-lemonade-interior.png")',
  patternSize: 'cover',
  border: '#B48ACE',
  cardBorder: '#C4A0D5',
  dividerColor: '#B48ACE',
  clearedTransactionBackground: '#E0D4EB',
  unclearedTransactionBackground: '#F3E5F5',
  transactionIncomeText: '#28623B',
  transactionExpenseText: '#9C2947',
  nav: '#51265F',
  buttonText: '#FFFFFF'
},
'cherry-cola': {
  shadow: '0 10px 24px rgba(40, 0, 5, 0.35)',
  cardBackground: 'linear-gradient(145deg, #760910 0%, #54050B 55%, #350507 100%)',
pattern: 'url("/themes/cherry-cola/cherry-cola-interior.png")',
homePattern: 'url("/themes/cherry-cola/cherry-cola-home.png")',
interiorPattern: 'url("/themes/cherry-cola/cherry-cola-interior.png")',
previewHomePattern: 'url("/themes/cherry-cola/cherry-cola-home.png")',
patternSize: 'cover',
  cardBorder: 'rgba(255, 202, 139, 0.65)',
  dividerColor: 'rgba(255, 202, 139, 0.25)',
  clearedTransactionBackground: '#380608',
  unclearedTransactionBackground: '#760910',
  transactionIncomeText: '#A7D56A',
  transactionPendingText: '#FFD08A',
  secondaryText: '#E6BFA9',
  warningText: '#FFADB2',
  nav: 'linear-gradient(145deg, #A50812 0%, #54050B 100%)',
  navActive: '#FFD18A',
  navInactive: '#FFDFB5',
  statusBar: '#54050B',
  buttonText: '#FFDFB5'
  },
  'crisco': {
    shadow: '0 10px 24px rgba(87, 53, 46, 0.25)',
    cardBackground: '#F3C5BF',
    pattern: 'url("/themes/crisco/secondary.png")',
    homePattern: 'url("/themes/crisco/home.png")',
    interiorPattern: 'url("/themes/crisco/secondary.png")',
    previewHomePattern: 'url("/themes/crisco/home.png")',
    patternSize: 'cover',
    cardBorder: '#D6A36C',
    dividerColor: '#C98F85',
    clearedTransactionBackground: '#F9DED8',
    unclearedTransactionBackground: '#E8AFA8',
    transactionIncomeText: '#246647',
    transactionPendingText: '#87304F',
    secondaryText: '#754C43',
    warningText: '#962D43',
    nav: 'linear-gradient(145deg, #285B56 0%, #193E3C 100%)',
    navActive: '#FFD0E7',
    navInactive: '#FFF0DF',
    statusBar: '#285B56',
    buttonText: '#FFFFFF'
  }
}

export function getThemeStyle(themeId) {
  return THEME_STYLES[themeId] ?? THEME_STYLES['honey-classic']
}

export function getThemeBackgroundPattern(themeStyle, page) {
  const pagePattern = page === 'Home' ? themeStyle.homePattern : themeStyle.interiorPattern
  return pagePattern ?? themeStyle.pattern
}

const BACKGROUND_DIRECTIONS = {
  'left-to-right': 'to right',
  'top-to-bottom': 'to bottom',
  diagonal: '135deg'
}

export function getThemeBackground(theme) {
  const backgroundStyle = theme?.backgroundStyle
  if (
    backgroundStyle?.type === 'gradient'
    && backgroundStyle.color1
    && backgroundStyle.color2
  ) {
    const direction = BACKGROUND_DIRECTIONS[backgroundStyle.direction] ?? BACKGROUND_DIRECTIONS.diagonal
    return `linear-gradient(${direction}, ${backgroundStyle.color1}, ${backgroundStyle.color2})`
  }
  return theme?.colors?.background
}

const PREVIEW_DARK_TEXT = '#241b14'
const PREVIEW_LIGHT_TEXT = '#fffaf2'

function colorChannels(color) {
  if (typeof color !== 'string') return null
  let value = color.replace('#', '')
  if (/^[\da-f]{3}$/i.test(value)) value = [...value].map(channel => channel + channel).join('')
  if (!/^[\da-f]{6}$/i.test(value)) return null
  return [
    parseInt(value.slice(0, 2), 16) / 255,
    parseInt(value.slice(2, 4), 16) / 255,
    parseInt(value.slice(4, 6), 16) / 255
  ]
}

function relativeLuminance(color) {
  const channels = Array.isArray(color) ? color : colorChannels(color)
  if (!channels) return null
  return channels.reduce((total, channel, index) => {
    const linear = channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4
    return total + linear * [0.2126, 0.7152, 0.0722][index]
  }, 0)
}

function contrastRatio(foreground, background) {
  const foregroundLuminance = relativeLuminance(foreground)
  const backgroundLuminance = relativeLuminance(background)
  if (foregroundLuminance === null || backgroundLuminance === null) return 1
  const brightest = Math.max(foregroundLuminance, backgroundLuminance)
  const darkest = Math.min(foregroundLuminance, backgroundLuminance)
  return (brightest + 0.05) / (darkest + 0.05)
}

export function previewTextColor(background, darkText = PREVIEW_DARK_TEXT, lightText = PREVIEW_LIGHT_TEXT) {
  return contrastRatio(darkText, background) >= contrastRatio(lightText, background)
    ? darkText
    : lightText
}

export function getIncomeTextColor(card, accent = card) {
  // Uncleared rows overlay the card with 8% accent; match that surface for contrast.
  const cardChannels = colorChannels(card)
  const accentChannels = colorChannels(accent)
  if (!cardChannels || !accentChannels) return previewTextColor(card, '#1D6339', '#77E0A0')
  const background = cardChannels.map((channel, index) => channel * 0.92 + accentChannels[index] * 0.08)
  const dark = previewTextColor(background, '#000000', '#FFFFFF') === '#000000'
  const channels = colorChannels(dark ? '#1D6339' : '#77E0A0')
  for (let step = 0; step <= 100; step++) {
    const color = `#${channels.map(channel =>
      Math.round((channel + ((dark ? 0 : 1) - channel) * step / 100) * 255).toString(16).padStart(2, '0')
    ).join('')}`
    if (contrastRatio(color, background) >= 4.5) return color
  }
  return dark ? '#000000' : '#FFFFFF'
}

export function getNavigationColors(background, accent) {
  const inactive = previewTextColor(background)
  const active = contrastRatio(accent, background) >= 4.5
    ? accent
    : inactive
  return { active, inactive }
}

const extraPresets = [
  ['glam', 'Material Girl', 'A little luxury, a little leopard and a whole lot of attitude. Rich mocha, champagne gold, pink orchids and timeless glamour.', '#F8E8D8', '#F8E8D8', '#C69A4B', '#2C201C', 'playfairDisplay', 'workSans'],
  ['monstera', 'Afternoon Shadows', 'Golden afternoon sunlight, lush houseplants, vintage gallery walls and warm, cozy neutrals.', '#D5C4A5', '#EDE4CF', '#758347', '#38382C', 'fraunces', 'outfit'],
  ['retro-groovy', 'Good Vibrations', 'A groovy 70s escape with retro rainbow waves, golden sunbursts, vintage teal and warm vanilla cream.', '#FCE8BD', '#FFF3D8', '#B84420', '#582B18', 'shrikhand', 'outfit'],
['modern-minimal', 'Side B', 'A nostalgic listening lounge with vintage stereos, cassette tapes, burnt-orange corduroy and warm amber light.', '#103B36', '#213D36', '#D98B4B', '#F2E1C8', 'abrilFatface', 'sora'],
  ['preppy-navy', 'Indigo Affair', 'A sophisticated affair with deep indigo, luxurious textures, timeless porcelain and understated gold.', '#0B1B3D', '#F7F4EC', '#C2A569', '#0B1B3D', 'playfairDisplay', 'montserrat'],
['coastal-clean', 'Saltwater Soul', 'A peaceful coastal escape with weathered beach cottages, golden dunes, sea glass and ocean breezes.', '#D4BD9F', '#F0E5D5', '#405E68', '#493C30', 'caveat', 'josefinSans'],
  ['sunflower-farmhouse', 'The Gatsby', 'Timeless Art Deco glamour with emerald velvet, antique gold, black marble and luxurious 1920s elegance.', '#101C18', '#163C32', '#D4AF71', '#F8EBD6', 'poiretOne', 'montserrat'],
  ['lavender-garden', 'Lavender Lemonade', 'A playful lilac patio with fresh lemonade, blooming purple flowers and warm summer string lights.', '#B48ACE', '#F3E5F5', '#794597', '#301439', 'cormorantGaramond', 'quicksand'],
  ['cherry-cola', 'Cherry Cola', 'Vintage soda-fountain glamour with glossy cherry reds, rich cola browns and warm vanilla cream.', '#411509', '#54050B', '#A50B12', '#FFDFB5', 'dancingScript', 'dmSans'],
['crisco', 'Crisco', 'Vintage Southern kitchens, country glamour, diamonds and disco.', '#E8AFA8', '#F3C5BF', '#A92D68', '#57352E', 'playfairDisplay', 'dmSans']
].map(([id, name, description, background, card, accent, text, headingFont, bodyFont]) => ({
  id,
  name,
  description,
  colors: { background, card, accent, text },
  headingFont,
  bodyFont
}))

export const THEME_PRESETS = [
  {
    id: 'honey-classic',
    name: 'Buzz Buzz',
    description: 'Parchment, honey, and wildflowers',
    colors: { background: '#FFF1D6', card: '#F6DDAE', accent: '#D99516', text: '#482609' },
    headingFont: 'breeSerif',
    bodyFont: 'nunito'
  },
  {
    id: 'plain-jane',
    name: 'Plain Jane',
    description: 'Simple, clean and distraction-free. Just your finances, without the extras.',
    colors: { background: '#F3F4F6', card: '#FFFFFF', accent: '#42464D', text: '#24272C' },
    headingFont: 'modernSans',
    bodyFont: 'modernSans'
  },
  {
    id: 'moody-plum',
    name: 'Moody Plum',
    description: 'Velvet plum, dusty rose, and champagne gold',
    colors: { background: '#200D19', card: '#381424', accent: '#813653', text: '#F5E9E5' },
    headingFont: 'cormorantGaramond',
    bodyFont: 'workSans'
  },
  {
    id: 'funky-pop',
    name: 'Miami Vice',
    description: '80s neon glamour, electric turquoise, and tropical sunsets.',
    colors: { background: '#080B20', card: '#21112E', accent: '#FF1493', text: '#FFF5FF' },
    headingFont: 'pacifico',
    bodyFont: 'outfit'
  },
  {
    id: 'pink-sugar',
    name: 'Pink Sugar',
    description: 'Dreamy pink clouds and dusty rose',
    colors: { background: '#FCE9ED', card: '#F8CDD5', accent: '#C77586', text: '#851C3C' },
    headingFont: 'pacifico',
    bodyFont: 'poppins'
  },
  {
    id: 'midnight',
    name: 'After Hours',
    description: 'Dreamy midnight skies, golden fairy lights and cozy blue evenings.',
    colors: { background: '#060E1C', card: '#14263D', accent: '#A5B5F5', text: '#F2F5FC' },
    headingFont: 'dancingScript',
    bodyFont: 'dmSans'
  },
  {
    id: 'forest-cabin',
    name: 'Unplugged',
    description: 'Escape to the woods with glowing cabin lights, towering evergreens, rustic walnut and warm parchment tones.',
    colors: { background: '#182619', card: '#F2E4C8', accent: '#DDA34F', text: '#292319' },
    headingFont: 'fraunces',
    bodyFont: 'outfit'
  },
  {
    id: 'bookstore',
    name: 'One More Chapter',
    description: 'A cozy literary escape with vintage botanical books, delicate wildflowers, warm linen and rich, timeless colors.',
    colors: { background: '#F9E7D2', card: '#F9E7D2', accent: '#C4868E', text: '#493329' },
    headingFont: 'playfairDisplay',
    bodyFont: 'workSans'
  },
  {
    id: 'desert-cactus',
    name: 'Desert Darling',
    description: 'A sun-kissed desert escape with blush adobe walls, flowering cacti, vintage Southwestern charm and soft earthy colors.',
    colors: { background: '#F4C2B9', card: '#FFF1E2', accent: '#A64D38', text: '#392D26' },
    headingFont: 'playfairDisplay',
    bodyFont: 'workSans'
  },
  {
    id: 'sage-stone',
    name: 'Grounded',
    description: 'Find your balance with natural jade stones, soft sage linen, eucalyptus, woodland ferns and earthy neutrals.',
    colors: { background: '#B4BDA5', card: '#F3ECDD', accent: '#526747', text: '#303C34' },
    headingFont: 'playfairDisplay',
    bodyFont: 'workSans'
  },
  {
    id: 'home-for-christmas',
    name: 'Home for Christmas',
    category: 'holiday',
    description: 'Cozy Christmas nights, glowing evergreens, rustic timber and antique gold.',
    colors: {
      background: '#252624',
      card: '#192D25',
      accent: '#B99A5D',
      text: '#EFE6D7'
    },
    headingFont: 'crimsonText',
    bodyFont: 'dmSans'
  },
  {
    id: 'sweet-nothings',
    name: 'Sweet Nothings',
    category: 'holiday',
    description: 'A nostalgic Valentine diner with cherry red booths, strawberry milkshakes, chrome and glowing pink neon.',
    colors: {
      background: '#2D1019',
      card: '#4B2030',
      accent: '#F3AAB8',
      text: '#FFF0D9'
    },
    headingFont: 'pacifico',
    bodyFont: 'dmSans'
  },
  {
    id: 'american-summer',
    name: 'American Summer',
    category: 'holiday',
    description: 'Nostalgic lakeside Americana with proud American flags, vintage navy, patriotic bunting and golden summer sunsets.',
    colors: {
      background: '#18283F',
      card: '#233A52',
      accent: '#A82F32',
      text: '#F4E5CB'
    },
    headingFont: 'breeSerif',
    bodyFont: 'dmSans'
  },
  {
    id: 'sweater-weather',
    name: 'Sweater Weather',
    category: 'holiday',
    description: 'Cozy farmhouse porches, plaid blankets, glowing lanterns, pumpkins and golden autumn leaves.',
    colors: {
      background: '#35271F',
      card: '#49362C',
      accent: '#9D4927',
      text: '#FFF0D9'
    },
    headingFont: 'fraunces',
    bodyFont: 'dmSans'
  },
  {
    id: 'april-showers',
    name: 'April Showers',
    category: 'holiday',
    description: 'A spring garden of colorful tulips, daffodils, lavender blossoms and birds at a stone birdbath.',
    colors: {
      background: '#655577',
      card: '#4D6041',
      accent: '#C68C9D',
      text: '#F8F3E8'
    },
    headingFont: 'cormorantGaramond',
    bodyFont: 'dmSans'
  },
  {
    id: 'witching-hour',
    name: 'Witching Hour',
    category: 'holiday',
    description: 'A mysterious Victorian Halloween night with moonlit gardens, flickering candles, black cats and antique brass.',
    colors: {
      background: '#211B24',
      card: '#382A3C',
      accent: '#9B4B23',
      text: '#F7E8D4'
    },
    headingFont: 'imFellEnglish',
    bodyFont: 'dmSans'
  },
  ...extraPresets
]

const defaultTheme = THEME_PRESETS[0]

export function getDefaultThemeSettings() {
  return {
    themeId: defaultTheme.id,
    headingFont: defaultTheme.headingFont,
    bodyFont: defaultTheme.bodyFont,
    appFont: defaultTheme.bodyFont,
    lineSpacing: 'normal',
    colors: { ...defaultTheme.colors }
  }
}

export function loadCustomThemes(storage = localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(CUSTOM_THEME_STORAGE_KEY) ?? '[]')
    return Array.isArray(saved) ? saved.filter(theme =>
      theme?.id
      && theme.name
      && theme.colors?.background
      && theme.colors?.card
      && theme.colors?.accent
      && theme.colors?.text
    ) : []
  } catch {
    return []
  }
}

export function saveCustomThemes(themes, storage = localStorage) {
  storage.setItem(CUSTOM_THEME_STORAGE_KEY, JSON.stringify(themes))
  return themes
}

export function loadThemeSettings(storage = localStorage) {
  const fallback = getDefaultThemeSettings()
  try {
    const saved = JSON.parse(storage.getItem(THEME_STORAGE_KEY) ?? 'null')
    const removedPresetSelected = ['pink', 'sage'].includes(saved?.themeId)
    const savedThemeId = removedPresetSelected
      ? defaultTheme.id
      : saved?.presetVersion === THEME_PRESET_VERSION
      ? saved?.themeId
      : (saved?.themeId === 'funky-pop' ? 'pink-sugar' : saved?.themeId)
    const legacyDesertSelection = saved?.themeId === 'desert-cactus'
      && saved?.presetVersion !== DESERT_DARLING_PRESET_VERSION
    const legacyBookstoreSelection = saved?.themeId === 'bookstore'
      && saved?.presetVersion !== ONE_MORE_CHAPTER_PRESET_VERSION
    const legacyGroundedSelection = saved?.themeId === 'sage-stone'
      && saved?.presetVersion !== GROUNDED_PRESET_VERSION
    const legacyGlamSelection = saved?.themeId === 'glam'
      && saved?.presetVersion !== MATERIAL_GIRL_PRESET_VERSION
    const legacyMonsteraSelection = saved?.themeId === 'monstera'
      && saved?.presetVersion !== AFTERNOON_SHADOWS_PRESET_VERSION
    const legacyRetroGroovySelection = saved?.themeId === 'retro-groovy'
      && saved?.presetVersion !== GOOD_VIBRATIONS_PRESET_VERSION
    const legacyPreppyNavySelection = saved?.themeId === 'preppy-navy'
      && saved?.presetVersion !== INDIGO_AFFAIR_PRESET_VERSION
    const legacyCherryColaSelection = saved?.themeId === 'cherry-cola'
  && saved?.presetVersion !== CHERRY_COLA_PRESET_VERSION
    const savedColors = saved?.themeId === 'forest-cabin' && saved?.presetVersion !== CABIN_PRESET_VERSION
      ? Object.fromEntries(Object.entries(saved?.colors ?? {}).filter(([key, color]) => color !== LEGACY_CABIN_COLORS[key]))
      : legacyDesertSelection
      ? Object.fromEntries(Object.entries(saved?.colors ?? {}).filter(([key, color]) => color !== LEGACY_DESERT_CACTUS_COLORS[key]))
      : legacyBookstoreSelection
      ? Object.fromEntries(Object.entries(saved?.colors ?? {}).filter(([key, color]) => color !== LEGACY_BOOKSTORE_COLORS[key]))
      : legacyGroundedSelection
      ? Object.fromEntries(Object.entries(saved?.colors ?? {}).filter(([key, color]) => color !== LEGACY_SAGE_STONE_COLORS[key]))
      : legacyGlamSelection
      ? Object.fromEntries(Object.entries(saved?.colors ?? {}).filter(([key, color]) => color !== LEGACY_GLAM_COLORS[key]))
      : legacyMonsteraSelection
      ? Object.fromEntries(Object.entries(saved?.colors ?? {}).filter(([key, color]) => color !== LEGACY_MONSTERA_COLORS[key]))
      : legacyRetroGroovySelection
      ? Object.fromEntries(Object.entries(saved?.colors ?? {}).filter(([key, color]) => color !== LEGACY_RETRO_GROOVY_COLORS[key]))
      : legacyPreppyNavySelection
      ? Object.fromEntries(Object.entries(saved?.colors ?? {}).filter(([key, color]) => color !== LEGACY_PREPPY_NAVY_COLORS[key]))
      : legacyCherryColaSelection
      ? Object.fromEntries(Object.entries(saved?.colors ?? {}).filter(([key, color]) => color !== LEGACY_CHERRY_COLA_COLORS[key]))
      : saved?.themeId === 'midnight' && saved?.presetVersion !== AFTER_HOURS_PRESET_VERSION
      ? Object.fromEntries(Object.entries(saved?.colors ?? {}).filter(([key, color]) => color !== LEGACY_MIDNIGHT_COLORS[key]))
      : saved?.themeId === 'pink-sugar' && saved?.presetVersion !== PINK_SUGAR_PRESET_VERSION
      ? Object.fromEntries(Object.entries(saved?.colors ?? {}).filter(([key, color]) => color !== LEGACY_PINK_SUGAR_COLORS[key]))
      : saved?.themeId === 'funky-pop'
      && saved?.presetVersion === THEME_PRESET_VERSION
      ? Object.fromEntries(Object.entries(saved?.colors ?? {}).filter(([key, color]) => color !== LEGACY_FUNKY_POP_COLORS[key]))
      : saved?.colors
    const preset = THEME_PRESETS.find(theme => theme.id === savedThemeId)
      ?? loadCustomThemes(storage).find(theme => theme.id === savedThemeId)
      ?? defaultTheme
    return {
      ...fallback,
      ...saved,
      themeId: preset.id,
      headingFont: legacyDesertSelection && saved?.headingFont === 'rye'
        || legacyBookstoreSelection && saved?.headingFont === 'imFellEnglish'
        || legacyGroundedSelection && saved?.headingFont === 'marcellus'
        || legacyGlamSelection && saved?.headingFont === 'parisienne'
        || legacyPreppyNavySelection && saved?.headingFont === 'montserrat'
        || legacyCherryColaSelection && saved?.headingFont === 'crimsonText'
        ? preset.headingFont
        : FONT_STYLES[saved?.headingFont] ? saved.headingFont : preset.headingFont,
      bodyFont: legacyDesertSelection
        && (saved?.bodyFont === 'nunito' || (!saved?.bodyFont && saved?.appFont === 'nunito'))
        || legacyBookstoreSelection
        && (saved?.bodyFont === 'libreBaskerville' || (!saved?.bodyFont && saved?.appFont === 'libreBaskerville'))
        || legacyGlamSelection
        && (saved?.bodyFont === 'poppins' || (!saved?.bodyFont && saved?.appFont === 'poppins'))
        || legacyRetroGroovySelection
        && (saved?.bodyFont === 'poppins' || (!saved?.bodyFont && saved?.appFont === 'poppins'))
        || legacyPreppyNavySelection
        && (saved?.bodyFont === 'sora' || (!saved?.bodyFont && saved?.appFont === 'sora'))
        ? preset.bodyFont
        : FONT_STYLES[saved?.bodyFont]
          ? saved.bodyFont
          : (FONT_STYLES[saved?.appFont] ? saved.appFont : preset.bodyFont),
      appFont: legacyDesertSelection && saved?.appFont === 'nunito'
        || legacyBookstoreSelection && saved?.appFont === 'libreBaskerville'
        || legacyGlamSelection && saved?.appFont === 'poppins'
        || legacyRetroGroovySelection && saved?.appFont === 'poppins'
        || legacyPreppyNavySelection && saved?.appFont === 'sora'
        ? preset.bodyFont
        : FONT_STYLES[saved?.appFont] ? saved.appFont : (preset.bodyFont ?? defaultTheme.bodyFont),
      lineSpacing: LINE_SPACING[saved?.lineSpacing] ? saved.lineSpacing : 'normal',
         backgroundStyle: ['gradient', 'solid', 'image'].includes(saved?.backgroundStyle?.type)
        ? { ...saved.backgroundStyle }
        : undefined,
      colors: { ...preset.colors, ...(!removedPresetSelected ? savedColors : {}) }
    }
  } catch {
    return fallback
  }
}

export function saveThemeSettings(settings, storage = localStorage) {
  const preset = THEME_PRESETS.find(theme => theme.id === settings.themeId)
    ?? loadCustomThemes(storage).find(theme => theme.id === settings.themeId)
    ?? defaultTheme
  const value = {
    presetVersion: preset.id === 'forest-cabin' ? CABIN_PRESET_VERSION
      : preset.id === 'desert-cactus' ? DESERT_DARLING_PRESET_VERSION
      : preset.id === 'bookstore' ? ONE_MORE_CHAPTER_PRESET_VERSION
      : preset.id === 'sage-stone' ? GROUNDED_PRESET_VERSION
      : preset.id === 'glam' ? MATERIAL_GIRL_PRESET_VERSION
      : preset.id === 'monstera' ? AFTERNOON_SHADOWS_PRESET_VERSION
      : preset.id === 'retro-groovy' ? GOOD_VIBRATIONS_PRESET_VERSION
      : preset.id === 'preppy-navy' ? INDIGO_AFFAIR_PRESET_VERSION
      : preset.id === 'cherry-cola' ? CHERRY_COLA_PRESET_VERSION
      : preset.id === 'pink-sugar' ? PINK_SUGAR_PRESET_VERSION
      : preset.id === 'midnight' ? AFTER_HOURS_PRESET_VERSION : THEME_PRESET_VERSION,
    themeId: preset.id,
    headingFont: FONT_STYLES[settings.headingFont] ? settings.headingFont : preset.headingFont,
    bodyFont: FONT_STYLES[settings.bodyFont] ? settings.bodyFont : preset.bodyFont,
    appFont: FONT_STYLES[settings.appFont] ? settings.appFont : (settings.bodyFont ?? preset.bodyFont),
    lineSpacing: LINE_SPACING[settings.lineSpacing] ? settings.lineSpacing : 'normal',
    backgroundStyle: ['gradient', 'solid', 'image'].includes(settings.backgroundStyle?.type)
      ? { ...settings.backgroundStyle }
      : undefined,
    colors: { ...preset.colors, ...(settings.colors ?? {}) }
  }
  storage.setItem(THEME_STORAGE_KEY, JSON.stringify(value))
  return value
}
