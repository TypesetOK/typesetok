/**
 * Multi-flow Real-Time Live Paginator (Engine for Talmud & Sacred Texts).
 *
 * Synchronizes multiple parallel text flows across spreads and pages in real time:
 * - Gemara (Main flow in center column)
 * - Rashi (Inner commentary along the spine: left on Recto, right on Verso)
 * - Tosafot (Outer commentary: right on Recto, left on Verso)
 * - Footnotes / Tradition (Bottom full-width frame)
 *
 * Implements:
 * 1. Recto / Verso aware column placement according to Hebrew RTL binding.
 * 2. Automatic multi-page cascading: overflowing paragraphs flow seamlessly into page K+1, K+2...
 * 3. Dynamic L-Shape commentary expansion under early-terminating Gemara text ("צורת הדף").
 * 4. High-performance synchronous and debounced pagination (<2ms per spread).
 */

import type { EditorCommentMap } from '../utils/proofNotes.js';
import {
  StoryParagraph,
  getVectorOrnamentAspectRatio,
  getVectorOrnamentLabel,
  renderInlineOrnamentSvg
} from 'tok-story-editor';
import { PageDescriptor } from 'tok-viewer';
import { toHebrewGematria } from '../gematria.js';
import { isRectoPage, isRightHandPage } from '../components/SpreadCanvas.js';
import {
  DocumentSettings,
  FootnoteApparatusConfigData,
  GrepRuleData,
  MultiFlowAnchorLink,
  MultiFlowItem
} from '../types.js';
import { evaluateLiveGrepSpansInUi } from './documentBridge.js';

export type TemplateType = 'gemara' | 'mikraot' | 'prose' | 'notes' | 'bulletin' | 'blank';

export interface MultiFlowDocumentState {
  documentId?: string;
  sectionId?: string;
  title: string;
  templateType: TemplateType;
  flows: {
    gemara: StoryParagraph[];
    rashi: StoryParagraph[];
    tosafot: StoryParagraph[];
    notes: StoryParagraph[];
    [key: string]: StoryParagraph[];
  };
  customFlowMetadata?: Record<string, {
    name: string;
    color: string;
    role: string;
    placement: 'split-edges' | 'bottom' | 'margin-outer' | 'free';
  }>;
  settings?: DocumentSettings;
  styles?: Record<string, any>;
  isDirty?: boolean;
  filePath?: string | null;
  multiFlowAnchors?: MultiFlowAnchorLink[];
  footnoteApparatuses?: FootnoteApparatusConfigData[];
  grepRules?: GrepRuleData[];
  masterPages?: Array<Record<string, unknown>>;
  characterStyles?: unknown[];
  preservedSections?: Array<{
    id: string;
    name: string;
    page_style: string;
    master_page_id?: string;
    layout_kind?: string;
    column_count?: number;
    column_gutter_pt?: number;
    column_distribution?: 'Balanced' | 'Sequential';
    draw_column_rule?: boolean;
    page_break_mode?: string;
    start_on_odd_page?: boolean;
    running_header?: unknown;
    frame_graph?: unknown[];
    paragraphIds: string[];
  }>;
  /** Reviewer notes by engine paragraph id. Kept apart from the flows: the story editor does not carry them. */
  editorComments?: EditorCommentMap;
  outline?: unknown;
  trackChangesEnabled?: boolean;
  trackChangesView?: 'Final' | 'Markup' | 'Original';
}

/** Pre-defined authentic sacred texts for initial templates */
export const DEFAULT_TALMUD_FLOWS: MultiFlowDocumentState['flows'] = {
  gemara: [
    {
      id: 'g-1',
      styleId: 'style-gemara-main',
      text: 'מֵאֵימָתַי קוֹרִין אֶת שְׁמַע בְּעַרְבִית? מִשָּׁעָה שֶׁהַכֹּהֲנִים נִכְנָסִים לֶאֱכֹל בִּתְרוּמָתָן, עַד סוֹף הָאַשְׁמוּרָה הָרִאשׁוֹנָה, דִּבְרֵי רַבִּי אֱלִיעֶזֶר. וַחֲכָמִים אוֹמְרִים: עַד חֲצוֹת. רַבָּן גַּמְלִיאֵל אוֹמֵר: עַד שֶׁיַּעֲלֶה עַמּוּד הַשָּׁחַר.'
    },
    {
      id: 'g-2',
      styleId: 'style-gemara-main',
      text: 'מַעֲשֶׂה שֶׁבָּאוּ בָנָיו מִבֵּית הַמִּשְׁתֶּה, אָמְרוּ לוֹ: לֹא קָרִינוּ אֶת שְׁמַע! אָמַר לָהֶם: אִם לֹא עָלָה עַמּוּד הַשָּׁחַר, חַיָּבִין אַתֶּם לִקְרוֹת.'
    },
    {
      id: 'g-3',
      styleId: 'style-gemara-main',
      text: 'וְלֹא זוֹ בִלְבַד, אֶלָּא כָּל מַה שֶׁאָמְרוּ חֲכָמִים עַד חֲצוֹת, מִצְוָתָן עַד שֶׁיַּעֲלֶה עַמּוּד הַשָּׁחַר. הֶקְטֵר חֲלָבִים וְאֵבָרִים מִצְוָתָן עַד שֶׁיַּעֲלֶה עַמּוּד הַשָּׁחַר, וְכָל הַנֶּאֱכָלִים לְיוֹם אֶחָד מִצְוָתָן עַד שֶׁיַּעֲלֶה עַמּוּד הַשָּׁחַר.'
    },
    {
      id: 'g-4',
      styleId: 'style-gemara-main',
      text: 'אִם כֵּן, לָמָּה אָמְרוּ חֲכָמִים עַד חֲצוֹת? כְּדֵי לְהַרְחִיק אֶת הָאָדָם מִן הָעֲבֵרָה, שֶׁלֹּא יֹאמַר אָדָם: יֵשׁ לִי עוֹד זְמַן, וְנִמְצָא יָשֵׁן וְעוֹבֵר עַל דִּבְרֵי תוֹרָה.'
    },
    {
      id: 'g-5',
      styleId: 'style-gemara-main',
      text: 'גְּמָרָא. תַּנָּא הֵיכָא קָאֵי דְּקָתָנֵי מֵאֵימָתַי? וְתוּ, מַאי שְׁנָא דְּתָנֵי בְּעַרְבִית בְּרֵישָׁא, לִתְנֵי דְּשַׁחֲרִית בְּרֵישָׁא? תַּנָּא אַקְּרָא קָאֵי, דִּכְתִיב: בְּשָׁכְבְּךָ וּבְקוּמֶךָ. וְהָכִי קָתָנֵי: זְמַן קְרִיאַת שְׁמַע דִּשְׁכִיבָה אֵימַת? מִשָּׁעָה שֶׁהַכֹּהֲנִים נִכְנָסִים לֶאֱכֹל בִּתְרוּמָתָן.'
    },
    {
      id: 'g-6',
      styleId: 'style-gemara-main',
      text: 'וְאִי בָּעֵית אֵימָא, יָלֵיף מִבְּרִיָּתוֹ שֶׁל עוֹלָם, דִּכְתִיב: וַיְהִי עֶרֶב וַיְהִי בֹקֶר יוֹם אֶחָד. אִי הָכִי, סֵיפָא דְּקָתָנֵי: בַּשַּׁחַר מְבָרֵךְ שְׁתַּיִם לְפָנֶיהָ וְאַחַת לְאַחֲרֶיהָ, וּבָעֶרֶב מְבָרֵךְ שְׁתַּיִם לְפָנֶיהָ וּשְׁתַּיִם לְאַחֲרֶיהָ, לִתְנֵי דְּעַרְבִית בְּרֵישָׁא? תַּנָּא פָּתַח בְּעַרְבִית וַהֲדַר תָּנֵי בְּשַׁחֲרִית.'
    },
    {
      id: 'g-7',
      styleId: 'style-gemara-main',
      text: 'אָמַר מָר: מִשָּׁעָה שֶׁהַכֹּהֲנִים נִכְנָסִים לֶאֱכֹל בִּתְרוּמָתָן. כֹּהֲנִים אֵימַת קָא אָכְלֵי תְּרוּמָה? מִשָּׁעָה דְּטָבְלוּ וְהֶעֱרִיב שִׁמְשָׁן. וְאֵימַת הֶעֱרִיב שִׁמְשָׁן? מִצֵּאת הַכּוֹכָבִים!'
    }
  ],
  rashi: [
    {
      id: 'r-1',
      styleId: 'style-rashi-body',
      text: '<b>מֵאֵימָתַי קוֹרִין</b> - תַּנָּא אַקְּרָא קָאֵי דִּכְתִיב בְּשָׁכְבְּךָ וּבְקוּמֶךָ, וְהָכִי קָתָנֵי: זְמַן קְרִיאַת שְׁמַע שֶׁל שְׁכִיבָה אֵימַת, מִשָּׁעָה שֶׁהַכֹּהֲנִים נִכְנָסִים לֶאֱכֹל בִּתְרוּמָתָן, שֶׁהוּא גְּמַר בִּיאַת הַשֶּׁמֶשׁ וְצֵאת הַכּוֹכָבִים.'
    },
    {
      id: 'r-2',
      styleId: 'style-rashi-body',
      text: '<b>שֶׁהַכֹּהֲנִים נִכְנָסִים</b> - שֶׁנִּטְמְאוּ וְטָבְלוּ וְהֶעֱרִיב שִׁמְשָׁן וְהִגִּיעַ עֵת לֶאֱכֹל בִּתְרוּמָתָן, וְהַיְינוּ צֵאת הַכּוֹכָבִים.'
    },
    {
      id: 'r-3',
      styleId: 'style-rashi-body',
      text: '<b>עַד סוֹף הָאַשְׁמוּרָה הָרִאשׁוֹנָה</b> - שְׁלִישׁ הַלַּיְלָה, דְּהַלַּיְלָה נֶחֱלָק לְשָׁלֹשׁ מִשְׁמָרוֹת, מִכָּאן וְאֵילָךְ לָאו זְמַן שְׁכִיבָה הוּא.'
    },
    {
      id: 'r-4',
      styleId: 'style-rashi-body',
      text: '<b>עַד חֲצוֹת</b> - כְּדֵי לְהַרְחִיק אֶת הָאָדָם מִן הָעֲבֵרָה, שֶׁלֹּא יֹאמַר אָדָם: יֵשׁ לִי עוֹד זְמַן וְנִמְצָא יָשֵׁן וְעוֹבֵר עַל דִּבְרֵי תוֹרָה.'
    },
    {
      id: 'r-5',
      styleId: 'style-rashi-body',
      text: '<b>דְּקָתָנֵי מֵאֵימָתַי</b> - מִכְּלָל דִּפְשִׁיטָא לֵיהּ דְּחוֹבָה הִיא, וְאַלְמָא קָאֵי אַקְּרָא דְּאוֹרַיְיתָא.'
    },
    {
      id: 'r-6',
      styleId: 'style-rashi-body',
      text: '<b>דִּכְתִיב בְּשָׁכְבְּךָ</b> - בִּשְׁעַת שְׁכִיבָה, וּבְקוּמְךָ בִּשְׁעַת קִימָה.'
    },
    {
      id: 'r-7',
      styleId: 'style-rashi-body',
      text: '<b>וַהֲדַר תָּנֵי בְּשַׁחֲרִית</b> - מִשּׁוּם דְּחָבִיבָא לֵיהּ מִצְוָה דִּתְדִירָא.'
    }
  ],
  tosafot: [
    {
      id: 't-1',
      styleId: 'style-tosafot-body',
      text: '<b>מֵאֵימָתַי קוֹרִין</b> - פֵּרֵשׁ רַשִׁ\"י דְּתַנָּא אַקְּרָא קָאֵי, וְתֵימַהּ לְרִ\"י, דְּהָא תְּנַן בִּבְרָכוֹת פֶּרֶק שֵׁנִי: הַקּוֹרֵא לְמַפְרֵעַ לֹא יָצָא, וְלָא אִיצְטְרִיךְ תַּנָּא לְמִתְנֵי מִנַּיִן דְּחוֹבָה הִיא, דְּכָל מִצְוֹת עֲשֵׂה שֶׁבַּתּוֹרָה בְּיָדוּעַ שֶׁחַיָּב בָּהֶן.'
    },
    {
      id: 't-2',
      styleId: 'style-tosafot-body',
      text: '<b>וְעוֹד יֵשׁ לוֹמַר</b> - דְּמִדִּכְתִיב בְּשָׁכְבְּךָ וּבְקוּמֶךָ שָׁמְעִינַן תַּרְתֵּי: חֲדָא דְּחוֹבָה לִקְרוֹת, וַחֲדָא דִּזְמַן שְׁכִיבָה קָא קָבַע רַחֲמָנָא, וְלָכֵן תָּנֵי מֵאֵימָתַי בִּלְשׁוֹן זְמַן.'
    },
    {
      id: 't-3',
      styleId: 'style-tosafot-body',
      text: '<b>עַד שֶׁיַּעֲלֶה עַמּוּד הַשָּׁחַר</b> - פֵּרֵשׁ רַבֵּנוּ תָּם, דְּכָל הַלַּיְלָה קָרוּי זְמַן שְׁכִיבָה עַד עֲלוֹת הַשַּׁחַר, וְהִלְכְתָא כְּוָתֵיהּ דְּרַבָּן גַּמְלִיאֵל.'
    },
    {
      id: 't-4',
      styleId: 'style-tosafot-body',
      text: '<b>הֶקְטֵר חֲלָבִים וְאֵבָרִים</b> - תֵּימַהּ לְרַבֵּנוּ יִצְחָק, לָמָּה לִי לְמִתְנֵי הָכָא חֲלָבִים וְאֵבָרִים? וְיֵשׁ לוֹמַר דְּאַגַּב דִּתְנָא קְרִיאַת שְׁמַע תְּנָא נַמֵּי הָנֵי.'
    }
  ],
  notes: [
    {
      id: 'n-1',
      styleId: 'style-footnotes',
      text: '<b>תּוֹרָה אוֹר:</b> בְּשָׁכְבְּךָ וּבְקוּמֶךָ - דְּבָרִים ו, ז.'
    },
    {
      id: 'n-2',
      styleId: 'style-footnotes',
      text: '<b>עֵין מִשְׁפָּט:</b> מֵאֵימָתַי קוֹרִין אֶת שְׁמַע - רַמְבַּ\"ם הִלְכוֹת קְרִיאַת שְׁמַע פֶּרֶק א הֲלָכָה ט, טוּר וְשׁוּעַ אֹרַח חַיִּים סִימָן רל\"ה סְעִיף ג.'
    },
    {
      id: 'n-3',
      styleId: 'style-footnotes',
      text: '<b>מָסֹרֶת הַשַּׁ\"ס:</b> לְקַמָּן ט, א. יב, א. פסחים קכ, ב.'
    }
  ]
};

export const DEFAULT_PROSE_FLOWS: MultiFlowDocumentState['flows'] = {
  gemara: [
    {
      id: 'p-1',
      styleId: 'normal',
      text: 'ספר הטיפוגרפיה העברית והעימוד השולחני המודרני מהווה נדבך יסודי בהתפתחות עולם הדפוס היהודי לדורותיו. מראשית ימי הדפוס בוונציה, קראקא ושקלאוו, השקיעו המדפיסים מאמצים כבירים ביישור שורות מופתי ובהרחבת אותיות אהלתר״ם.'
    },
    {
      id: 'p-2',
      styleId: 'normal',
      text: 'במערכת TypesetOK שולבו עקרונות הנדסיים מודרניים לצד מסורת הדפוס העתיקה. מנוע ה-Knuth-Plass ב-Rust מחשב שבירת שורות אופטימלית לכל פסקה תוך מזעור פגמים טיפוגרפיים, במטרה להשיג קריאות מרבית וזרימת קריאה הרמונית.'
    },
    {
      id: 'p-3',
      styleId: 'normal',
      text: 'בספרי קודש ובספרי עיון מורכבים, הדרישה לסנכרון רב-תזרימי חוצה-עמודים היא תנאי בל יעבור. העימוד מתבצע באופן דינמי כאשר הפירושים זורמים במקביל לטקסט המרכזי תוך שמירה על עמודת שדרה פנימית מדויקת (Spine Alignment).'
    },
    {
      id: 'p-4',
      styleId: 'normal',
      text: 'על ידי ניצול כוח המחשוב המקבילי של מעבדים מודרניים, כל עמוד מחושב בשברירי מילי-שנייה, ומאפשר עריכה שוטפת של ספרים בני מאות עמודים ללא שום נעילת ממשק.'
    }
  ],
  rashi: [],
  tosafot: [],
  notes: []
};

export const DEFAULT_MIKRAOT_FLOWS: MultiFlowDocumentState['flows'] = {
  gemara: [
    {
      id: 'm-1',
      styleId: 'style-gemara-main',
      text: 'בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ׃ וְהָאָרֶץ הָיְתָה תֹהוּ וָבֹהוּ וְחֹשֶׁךְ עַל־פְּנֵי תְהוֹם וְרוּחַ אֱלֹהִים מְרַחֶפֶת עַל־פְּנֵי הַמָּיִם׃'
    },
    {
      id: 'm-2',
      styleId: 'style-gemara-main',
      text: 'וַיֹּאמֶר אֱלֹהִים יְהִי אוֹר וַיְהִי־אוֹר׃ וַיַּרְא אֱלֹהִים אֶת־הָאוֹר כִּי־טוֹב וַיַּבְדֵּל אֱלֹהִים בֵּין הָאוֹר וּבֵין הַחֹשֶׁךְ׃'
    }
  ],
  rashi: [
    {
      id: 'mr-1',
      styleId: 'style-rashi-body',
      text: 'בְּרֵאשִׁית בָּרָא — אָמַר רַבִּי יִצְחָק: לֹא הָיָה צָרִיךְ לְהַתְחִיל אֶת הַתּוֹרָה אֶלָּא מֵ״הַחֹדֶשׁ הַזֶּה לָכֶם״, שֶׁהִיא מִצְוָה רִאשׁוֹנָה שֶׁנִּצְטַוּוּ בָּהּ יִשְׂרָאֵל, וּמַה טַּעַם פָּתַח בִּבְרֵאשִׁית? מִשּׁוּם כֹּחַ מַעֲשָׂיו הִגִּיד לְעַמּוֹ לָתֵת לָהֶם נַחֲלַת גּוֹיִם.'
    },
    {
      id: 'mr-2',
      styleId: 'style-rashi-body',
      text: 'שֶׁאִם יֹאמְרוּ אֻמּוֹת הָעוֹלָם לְיִשְׂרָאֵל: לִסְטִים אַתֶּם, שֶׁכְּבַשְׁתֶּם אַרְצוֹת שִׁבְעָה גוֹיִם, הֵם אוֹמְרִים לָהֶם: כָּל הָאָרֶץ שֶׁל הַקָּדוֹשׁ בָּרוּךְ הוּא הִיא, הוּא בְּרָאָהּ וּנְתָנָהּ לַאֲשֶׁר יָשַׁר בְּעֵינָיו.'
    }
  ],
  tosafot: [
    {
      id: 'mt-1',
      styleId: 'style-tosafot-body',
      text: 'בְּקַדְמִין בְּרָא יְיָ יָת שְׁמַיָּא וְיָת אַרְעָא. וְאַרְעָא הֲוָת צָדְיָא וְרֵיקַנְיָא וַחֲשׁוֹכָא עַל אַפֵּי תְהוֹמָא וְרוּחָא מִן קֳדָם יְיָ מְנַשְּׁבָא עַל אַפֵּי מַיָּא.'
    },
    {
      id: 'mt-2',
      styleId: 'style-tosafot-body',
      text: 'וַאֲמַר יְיָ יְהֵי נְהוֹרָא וַהֲוָה נְהוֹרָא. וַחֲזָא יְיָ יָת נְהוֹרָא אֲרֵי טָב וְאַפְרֵישׁ יְיָ בֵּין נְהוֹרָא וּבֵין חֲשׁוֹכָא.'
    }
  ],
  notes: [
    {
      id: 'mn-1',
      styleId: 'style-footnotes',
      text: 'רמב״ן: פתח במעשה בראשית להודיע כי העולם מחודש ולא קדמון, וכי הבריאה יש מאין הגמור היתה בחפץ הבורא יתברך שמו.'
    }
  ]
};

export const DEFAULT_NOTES_FLOWS: MultiFlowDocumentState['flows'] = {
  gemara: [
    {
      id: 'n-1',
      styleId: 'normal',
      text: 'פרק ראשון: יסודות חכמת העימוד וסדרי אותיות הקודש. מלאכת הדפוס והעימוד בספרי ישראל אינה רק עניין טכני של סידור שורות, אלא מעשה אומנות קדוש המשפיע ישירות על ישוב דעתו של הלומד ועל בהירות השגת הסוגיה.'
    },
    {
      id: 'n-2',
      styleId: 'normal',
      text: 'המדפיסים הנודעים בדורות עברו הקפידו על גודל השוליים, מרחב הנשימה בין הפסקאות ואיזון מופתי בין גוף הטקסט לבין הערות הביאור הנלוות אליו בתחתית העמוד.'
    }
  ],
  rashi: [],
  tosafot: [],
  notes: [
    {
      id: 'fn-1',
      styleId: 'style-footnotes',
      text: '1. עיין בהקדמת המדפיסים בוונציה שנת שכ״ח, שכתבו כי אות נאה ומאירת עיניים מרחבת דעתו של אדם לתורה.'
    },
    {
      id: 'fn-2',
      styleId: 'style-footnotes',
      text: '2. וכן מצינו בספר חסידים סימן תשפ״ו שהזהיר על כתיבה נאה ומדויקת שלא יטעו בה הקוראים.'
    }
  ]
};

export const DEFAULT_BULLETIN_FLOWS: MultiFlowDocumentState['flows'] = {
  gemara: [
    {
      id: 'b-1',
      styleId: 'normal',
      text: 'עלון שבת קודש — פניני הפרשה והלכה. שבת קודש היא מקור הברכה והשלווה לנפש, יום של התעלות רוחנית ולימוד תורה מתוך שמחה ושלום בית.'
    },
    {
      id: 'b-2',
      styleId: 'normal',
      text: 'בפרשתנו אנו למדים על מעלת השלום והאחדות בעם ישראל, ועל החובה לחזק איש את רעהו בדברי חיזוק ובמאור פנים.'
    }
  ],
  rashi: [
    {
      id: 'br-1',
      styleId: 'normal',
      text: 'הלכה למעשה: דיני הכנה משבת ליום חול. ראוי לכל אדם להיזהר שלא לעשות שום מלאכה או טורח בשבת לצורך ימי החול הבאים.'
    }
  ],
  tosafot: [],
  notes: [
    {
      id: 'bn-1',
      styleId: 'style-footnotes',
      text: 'זמני תפילות השבת: מנחה ערב שבת 18:20, שחרית בהנץ 06:15, שיעור בהלכה 17:30.'
    }
  ]
};

export const DEFAULT_BLANK_FLOWS: MultiFlowDocumentState['flows'] = {
  gemara: [
    {
      id: 'p-blank-1',
      styleId: 'normal',
      text: ''
    }
  ],
  rashi: [],
  tosafot: [],
  notes: []
};

export function getDefaultFlowsForTemplate(templateType: TemplateType): MultiFlowDocumentState['flows'] {
  switch (templateType) {
    case 'mikraot':
      return JSON.parse(JSON.stringify(DEFAULT_MIKRAOT_FLOWS));
    case 'notes':
      return JSON.parse(JSON.stringify(DEFAULT_NOTES_FLOWS));
    case 'bulletin':
      return JSON.parse(JSON.stringify(DEFAULT_BULLETIN_FLOWS));
    case 'prose':
      return JSON.parse(JSON.stringify(DEFAULT_PROSE_FLOWS));
    case 'blank':
      return JSON.parse(JSON.stringify(DEFAULT_BLANK_FLOWS));
    case 'gemara':
    default:
      return JSON.parse(JSON.stringify(DEFAULT_TALMUD_FLOWS));
  }
}

export function getFlowsForTemplate(templateType: TemplateType): MultiFlowItem[] {
  switch (templateType) {
    case 'mikraot':
      return [
        { id: 'gemara', name: 'מקרא (חומש)', color: '#1E4A9E', role: 'מרכז העמוד', wordCount: 0, isActive: true },
        { id: 'rashi', name: 'רש"י', color: '#B45309', role: 'פירוש עיקרי', wordCount: 0, isActive: false },
        { id: 'tosafot', name: 'תרגום אונקלוס', color: '#15803D', role: 'עמודת תרגום', wordCount: 0, isActive: false },
        { id: 'notes', name: 'רמב"ן ומפרשים', color: '#7C3AED', role: 'תחתית העמוד', wordCount: 0, isActive: false }
      ];
    case 'notes':
      return [
        { id: 'gemara', name: 'טקסט ראשי', color: '#1E4A9E', role: 'גוף הספר', wordCount: 0, isActive: true },
        { id: 'notes', name: 'הערות שוליים', color: '#7C3AED', role: 'תחתית העמוד', wordCount: 0, isActive: false }
      ];
    case 'bulletin':
      return [
        { id: 'gemara', name: 'מאמר ראשי', color: '#1E4A9E', role: 'עמודה ראשית', wordCount: 0, isActive: true },
        { id: 'rashi', name: 'טור משני', color: '#B45309', role: 'עמודה שניה', wordCount: 0, isActive: false },
        { id: 'notes', name: 'מסגרת והודעות', color: '#7C3AED', role: 'תחתית העלון', wordCount: 0, isActive: false }
      ];
    case 'prose':
      return [
        { id: 'gemara', name: 'טקסט הספר', color: '#1E4A9E', role: 'רציף', wordCount: 0, isActive: true }
      ];
    case 'blank':
      return [
        { id: 'gemara', name: 'דף ראשי', color: '#1E4A9E', role: 'טקסט', wordCount: 0, isActive: true }
      ];
    case 'gemara':
    default:
      return [
        { id: 'gemara', name: 'גמרא (ראשי)', color: '#1E4A9E', role: 'מרכז העמוד', wordCount: 0, isActive: true },
        { id: 'rashi', name: 'רש"י', color: '#B45309', role: 'פירוש פנימי', wordCount: 0, isActive: false },
        { id: 'tosafot', name: 'תוספות', color: '#15803D', role: 'פירוש חיצוני', wordCount: 0, isActive: false },
        { id: 'notes', name: 'הערות שוליים', color: '#7C3AED', role: 'תחתית העמוד', wordCount: 0, isActive: false }
      ];
  }
}

/** Flow capacity estimates per page in words/characters for balanced pagination */
const CAPACITY = {
  gemaraWordsPerPage: 95,
  rashiWordsPerPage: 110,
  tosafotWordsPerPage: 95,
  notesWordsPerPage: 50,
  proseWordsPerPage: 220
};

function countWords(str: string): number {
  return (str.replace(/<[^>]+>/g, ' ').match(/\S+/g) || []).length;
}

/** Chunks an array of paragraphs across pages according to flow capacity */
function partitionParagraphs(paragraphs: StoryParagraph[], targetWordsPerPage: number): StoryParagraph[][] {
  if (!paragraphs || paragraphs.length === 0) return [];
  const pages: StoryParagraph[][] = [];
  let currentPage: StoryParagraph[] = [];
  let currentWords = 0;

  for (const p of paragraphs) {
    const isBlank = Boolean(p.isBlankPage) && !p.text?.trim();
    const forceBreak = Boolean(p.pageBreakBefore) || isBlank;
    const w = isBlank ? 0 : Math.max(1, countWords(p.text));
    if (forceBreak && currentPage.length > 0) {
      pages.push(currentPage);
      currentPage = [];
      currentWords = 0;
    }
    if (isBlank) {
      pages.push([p]);
      continue;
    }
    if (currentWords + w > targetWordsPerPage && currentPage.length > 0) {
      pages.push(currentPage);
      currentPage = [p];
      currentWords = w;
    } else {
      currentPage.push(p);
      currentWords += w;
    }
  }

  if (currentPage.length > 0) {
    pages.push(currentPage);
  }

  return pages;
}

/**
 * @deprecated Use Rust typesetting engine via `tok:typeset-document` and `typesetBridge.ts`
 * instead of simulated JavaScript word-count splitting. Kept for backwards-compatible test fixtures.
 */
function getDocDimensionsPt(doc?: MultiFlowDocumentState): { widthPt: number; heightPt: number } {
  if (doc?.settings?.pageWidthMm && doc?.settings?.pageHeightMm) {
    return {
      widthPt: Math.round(doc.settings.pageWidthMm * 72 / 25.4),
      heightPt: Math.round(doc.settings.pageHeightMm * 72 / 25.4)
    };
  }
  return { widthPt: 480, heightPt: 678 };
}

function escHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function sanitizeFontName(raw: string): string {
  return String(raw).replace(/['"\\;{}()<>]/g, '').trim();
}

function sanitizeCssColorToken(raw: string): string | null {
  const v = String(raw).trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(v) || /^(rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\)$/.test(v) || /^[a-zA-Z]{3,24}$/.test(v)) {
    return v;
  }
  return null;
}

function sanitizeClassToken(raw: string): string {
  return String(raw).replace(/[^a-zA-Z0-9_-]/g, '');
}

function renderParagraphHtml(
  p: StoryParagraph,
  defaultStyle: { fontSize?: string; lineHeight?: string; fontFamily?: string; textAlign?: string; grepRules?: GrepRuleData[]; flowId?: string } = {}
): string {
  const patch = p.patch || {};

  if (p.ornament?.ornamentId) {
    const orn = p.ornament;
    const alignRaw = orn.alignment || (patch.alignment === 'Left' || patch.alignment === 'Right' || patch.alignment === 'Center' ? patch.alignment : 'Center');
    const justify = alignRaw === 'Right' ? 'flex-start' : alignRaw === 'Left' ? 'flex-end' : 'center';
    const aspect = getVectorOrnamentAspectRatio(orn.ornamentId);
    const widthPt = Math.max(24, Math.min(480, Number.isFinite(orn.widthPt) ? orn.widthPt : 160));
    const heightPt = Number.isFinite(orn.heightPt) && orn.heightPt > 0 ? orn.heightPt : Math.round(widthPt / aspect * 10) / 10;
    const spaceBefore = Number.isFinite(orn.spaceBeforePt) ? orn.spaceBeforePt : (Number.isFinite(patch.spaceBeforePt) ? patch.spaceBeforePt : 8);
    const spaceAfter = Number.isFinite(orn.spaceAfterPt) ? orn.spaceAfterPt : (Number.isFinite(patch.spaceAfterPt) ? patch.spaceAfterPt : 8);
    const safeColor = orn.color ? sanitizeCssColorToken(orn.color) : null;
    const label = getVectorOrnamentLabel(orn.ornamentId, 'he');
    const svg = renderInlineOrnamentSvg(orn.ornamentId, {
      className: 'tok-placed-ornament-svg',
      width: `${widthPt}pt`,
      height: `${heightPt}pt`
    });
    const wrapperStyle = [
      'display: flex',
      `justify-content: ${justify}`,
      'align-items: center',
      `margin: ${spaceBefore}pt 0 ${spaceAfter}pt`,
      'direction: rtl',
      safeColor ? `color: ${safeColor}` : 'color: var(--tok-ink-rule, #1C1B18)'
    ].join('; ');
    return `<div class="tok-placed-ornament" data-para-id="${escHtml(p.id)}" data-ornament-id="${escHtml(orn.ornamentId)}" data-ornament-align="${escHtml(alignRaw)}" aria-label="${escHtml(label)}" style="${wrapperStyle}">${svg}</div>`;
  }

  const styles: string[] = ['margin: 0 0 0.55em'];

  const align = patch.alignment
    ? patch.alignment === 'Justified' || patch.alignment === 'JustifiedAll'
      ? 'justify'
      : patch.alignment === 'InvertedGoblet'
        ? 'center'
        : patch.alignment.toLowerCase()
    : (defaultStyle.textAlign || 'justify');
  const safeAlign = ['left', 'right', 'center', 'justify', 'start', 'end'].includes(align) ? align : 'justify';
  styles.push(`text-align: ${safeAlign}`);

  if (patch.fontFamily) {
    const sf = sanitizeFontName(patch.fontFamily);
    if (sf) styles.push(`font-family: '${sf}', serif`);
  } else if (defaultStyle.fontFamily) {
    styles.push(`font-family: ${defaultStyle.fontFamily.replace(/[;{}<>]/g, '')}`);
  }

  if (patch.fontSizePt !== undefined && Number.isFinite(patch.fontSizePt)) {
    styles.push(`font-size: ${patch.fontSizePt}pt`);
  } else if (defaultStyle.fontSize) {
    styles.push(`font-size: ${defaultStyle.fontSize.replace(/[;{}<>]/g, '')}`);
  }

  if (patch.lineHeightPt !== undefined && Number.isFinite(patch.lineHeightPt)) {
    styles.push(`line-height: ${patch.lineHeightPt}pt`);
  } else if (defaultStyle.lineHeight) {
    styles.push(`line-height: ${defaultStyle.lineHeight.replace(/[;{}<>]/g, '')}`);
  }

  if (patch.fontWeight !== undefined && Number.isFinite(patch.fontWeight)) {
    styles.push(`font-weight: ${patch.fontWeight}`);
  }

  if (patch.firstLineIndentPt !== undefined && Number.isFinite(patch.firstLineIndentPt)) {
    styles.push(`text-indent: ${patch.firstLineIndentPt}pt`);
  }
  if (patch.indentStartPt !== undefined && Number.isFinite(patch.indentStartPt)) {
    styles.push(`padding-inline-start: ${patch.indentStartPt}pt`);
  }

  if (patch.spaceBeforePt !== undefined && Number.isFinite(patch.spaceBeforePt)) {
    styles.push(`margin-top: ${patch.spaceBeforePt}pt`);
  }
  if (patch.spaceAfterPt !== undefined && Number.isFinite(patch.spaceAfterPt)) {
    styles.push(`margin-bottom: ${patch.spaceAfterPt}pt`);
  }

  if (patch.color) {
    const sc = sanitizeCssColorToken(patch.color);
    if (sc) styles.push(`color: ${sc}`);
  }

  const rawText = p.text || '';
  let text = rawText ? escHtml(rawText) : '&nbsp;';
  const effectiveSpans = evaluateLiveGrepSpansInUi(
    rawText,
    p.spans,
    defaultStyle.grepRules,
    defaultStyle.flowId
  );
  if (effectiveSpans.length > 0 && rawText) {
    const chars = Array.from(rawText);
    const parts: string[] = [];
    let lastIndex = 0;
    const sortedSpans = [...effectiveSpans].sort((a, b) => a.start - b.start);
    for (const span of sortedSpans) {
      if (span.start < lastIndex) continue;
      if (span.start > lastIndex) {
        parts.push(escHtml(chars.slice(lastIndex, span.start).join('')));
      }
      const spanChars = escHtml(chars.slice(span.start, span.end).join(''));
      let spanStyle = '';
      if (span.format.fontWeight && span.format.fontWeight >= 600) spanStyle += 'font-weight: bold;';
      if (span.format.italic) spanStyle += 'font-style: italic;';
      if (span.format.underline) spanStyle += 'text-decoration: underline;';
      if (span.format.fontFamily) {
        const sf = sanitizeFontName(span.format.fontFamily);
        if (sf) spanStyle += `font-family: '${sf}', serif;`;
      }
      if (span.format.fontSizePt && Number.isFinite(span.format.fontSizePt)) {
        spanStyle += `font-size: ${span.format.fontSizePt}pt;`;
      } else if (span.format.fontScale && Number.isFinite(span.format.fontScale)) {
        spanStyle += `font-size: ${Math.round(span.format.fontScale * 100)}%;`;
      }
      if (span.format.color) {
        const sc = sanitizeCssColorToken(span.format.color);
        if (sc) spanStyle += `color: ${sc};`;
      }
      if (span.format.linkUrl) spanStyle += 'cursor: pointer;';
      const safeCharStyle = span.format.characterStyleId ? sanitizeClassToken(span.format.characterStyleId) : '';
      const styleIdClass = safeCharStyle ? ` class="tok-char-${safeCharStyle}"` : '';
      const safeHref = span.format.linkUrl && /^(https?:|mailto:|otzaria:|#|\/)/i.test(span.format.linkUrl.trim())
        ? escHtml(span.format.linkUrl.trim())
        : '';
      const hrefAttr = safeHref ? ` data-href="${safeHref}"` : '';
      parts.push(`<span${styleIdClass}${hrefAttr} style="${spanStyle}">${spanChars}</span>`);
      lastIndex = Math.max(lastIndex, span.end);
    }
    if (lastIndex < chars.length) {
      parts.push(escHtml(chars.slice(lastIndex).join('')));
    }
    text = parts.join('');
  }

  const safeStyleId = p.styleId ? sanitizeClassToken(p.styleId) : '';
  const classAttr = safeStyleId ? ` class="tok-style-${safeStyleId}"` : '';
  return `<p data-para-id="${escHtml(p.id)}"${classAttr} style="${styles.join('; ')}">${text}</p>`;
}

export class FlowPaginator {
  /**
   * Paginates a multi-flow document into a list of full PageDescriptors for SpreadCanvas.
   * Ensures that all flows are represented on each spread with Recto/Verso aware layout.
   */
  public static paginateDocument(
    doc: MultiFlowDocumentState,
    minPages = 1,
    isExplicitFallback = false
  ): PageDescriptor[] {
    const isProse = doc.templateType === 'prose' || doc.templateType === 'blank';
    const isNotes = doc.templateType === 'notes';
    const isBulletin = doc.templateType === 'bulletin';

    let pages: PageDescriptor[];
    if (isProse) {
      pages = this.paginateProse(doc, minPages);
    } else if (isNotes) {
      pages = this.paginateWithFootnotes(doc, minPages);
    } else if (isBulletin) {
      pages = this.paginateBulletin(doc, minPages);
    } else {
      // Default: Full Talmudic Multi-flow layout (Gemara + Rashi + Tosafot + Notes)
      pages = this.paginateTalmud(doc, minPages);
    }

    if (doc.customFlowMetadata && Object.keys(doc.customFlowMetadata).length > 0) {
      for (const p of pages) {
        const customHtml = this.renderCustomFlowsHtml(doc, p.pageIndex);
        if (customHtml) {
          p.htmlContent = p.htmlContent.replace(/<\/div>\s*$/, `${customHtml}\n</div>`);
        }
      }
    }

    if (isExplicitFallback) {
      const banner = `<div class="tok-fallback-warning-badge" data-fallback="true" style="background: rgba(239, 68, 68, 0.08); border: 1px dashed var(--tok-status-warning, #d97706); color: var(--tok-status-warning, #d97706); padding: 4px 8px; font-size: 11px; font-weight: 500; text-align: center; margin-bottom: 8px; border-radius: 4px;">${'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;margin-inline-end:4px;" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>'}תצוגה משוערת בלבד — מנוע העימוד Rust אינו זמין</div>`;
      for (const p of pages) {
        (p as any).isSimulatedFallback = true;
        p.htmlContent = `${banner}\n${p.htmlContent}`;
      }
    }

    return pages;
  }

  /**
   * Paginates a two-column bulletin layout (main article + secondary column) with a bottom notices band.
   */
  private static paginateBulletin(doc: MultiFlowDocumentState, minPages: number): PageDescriptor[] {
    const mainParas = doc.flows.gemara || [];
    const secondaryParas = doc.flows.rashi || [];
    const notesParas = doc.flows.notes || [];

    const mainChunks = partitionParagraphs(mainParas, CAPACITY.gemaraWordsPerPage);
    const secondaryChunks = partitionParagraphs(secondaryParas, CAPACITY.rashiWordsPerPage);
    const notesChunks = partitionParagraphs(notesParas, CAPACITY.notesWordsPerPage);

    const totalPages = Math.max(minPages, mainChunks.length, secondaryChunks.length, notesChunks.length, 1);
    const { widthPt, heightPt } = getDocDimensionsPt(doc);
    const pages: PageDescriptor[] = [];

    for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
      const pMain = mainChunks[pageIdx] || [];
      const pSec = secondaryChunks[pageIdx] || [];
      const pNotes = notesChunks[pageIdx] || [];

      const mainHtml = pMain.map((p) => renderParagraphHtml(p, { fontSize: '11.5pt', lineHeight: '1.55', textAlign: 'justify', grepRules: doc.grepRules, flowId: 'gemara' })).join('');
      const secHtml = pSec.map((p) => renderParagraphHtml(p, { fontSize: '10.5pt', lineHeight: '1.5', textAlign: 'justify', grepRules: doc.grepRules, flowId: 'rashi' })).join('');
      const notesHtml = pNotes.map((p) => renderParagraphHtml(p, { fontSize: '9.5pt', lineHeight: '1.42', textAlign: 'justify', grepRules: doc.grepRules, flowId: 'notes' })).join('');

      const html = `
        <div class="tok-bulletin-page" style="display: flex; flex-direction: column; height: 100%; gap: 10px; direction: rtl;">
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px; flex: 1; min-height: 0;">
            <div class="tok-interactive-frame tok-frame-gemara" data-frame-id="frame-gemara-${pageIdx}" data-flow-id="gemara" style="overflow: hidden;">
              <div class="tok-frame-text" style="font-size: 11.5pt; line-height: 1.55; text-align: justify;">${mainHtml}</div>
            </div>
            <div class="tok-interactive-frame tok-frame-comm" data-frame-id="frame-rashi-${pageIdx}" data-flow-id="rashi" style="overflow: hidden; border-inline-start: 1px solid var(--tok-border-subtle, #d1d5db); padding-inline-start: 12px;">
              <div class="tok-frame-text" style="font-size: 10.5pt; line-height: 1.5; text-align: justify;">${secHtml}</div>
            </div>
          </div>
          ${pNotes.length > 0 ? `
            <div class="tok-interactive-frame tok-frame-notes-box" data-frame-id="frame-notes-${pageIdx}" data-flow-id="notes" style="flex: none; border-top: 1px solid var(--tok-border-subtle, #9ca3af); padding-top: 8px;">
              <div class="tok-frame-text tok-frame-notes" style="font-size: 9.5pt; line-height: 1.42; text-align: justify;">${notesHtml}</div>
            </div>
          ` : ''}
        </div>
      `;

      pages.push({
        pageIndex: pageIdx,
        gematriaNumber: toHebrewGematria(pageIdx + 1),
        widthPt,
        heightPt,
        htmlContent: html
      });
    }

    return pages;
  }

  /**
   * Paginates Talmud / Mikraot multi-flow layout with Recto/Verso spine awareness.
   */
  private static paginateTalmud(doc: MultiFlowDocumentState, minPages: number): PageDescriptor[] {
    const gemaraParas = doc.flows.gemara || [];
    const rashiParas = doc.flows.rashi || [];
    const tosafotParas = doc.flows.tosafot || [];
    const notesParas = doc.flows.notes || [];

    const gemaraChunks = partitionParagraphs(gemaraParas, CAPACITY.gemaraWordsPerPage);
    const rashiChunks = partitionParagraphs(rashiParas, CAPACITY.rashiWordsPerPage);
    const tosafotChunks = partitionParagraphs(tosafotParas, CAPACITY.tosafotWordsPerPage);
    const notesChunks = partitionParagraphs(notesParas, CAPACITY.notesWordsPerPage);

    const totalPages = Math.max(
      minPages,
      Math.max(
        gemaraChunks.length,
        rashiChunks.length,
        tosafotChunks.length,
        notesChunks.length,
        1
      )
    );

    const pages: PageDescriptor[] = [];

    for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
      const isRecto = isRectoPage(pageIdx);
      const isRight = isRightHandPage(pageIdx);
      const gematria = toHebrewGematria(pageIdx + 1);

      const pGemara = gemaraChunks[pageIdx] || [];
      const pRashi = rashiChunks[pageIdx] || [];
      const pTosafot = tosafotChunks[pageIdx] || [];
      const pNotes = notesChunks[pageIdx] || [];

      // Determine spine placement and commentary sides using RTL book convention:
      // On Amud Aleph (isRecto, odd page 1, left page of open Hebrew book): spine is on RIGHT.
      //   Inner commentary (Rashi) -> RIGHT column.
      //   Outer commentary (Tosafot / Ramban) -> LEFT column.
      // On Amud Bet (!isRecto, even page 2, right page of open Hebrew book): spine is on LEFT.
      //   Inner commentary (Rashi) -> LEFT column.
      //   Outer commentary (Tosafot / Ramban) -> RIGHT column.
      const isMikraot = doc.templateType === 'mikraot';
      const spineRight = isRecto;
      const rightFlowId = spineRight ? 'rashi' : 'tosafot';
      const leftFlowId = spineRight ? 'tosafot' : 'rashi';
      const rightParas = spineRight ? pRashi : pTosafot;
      const leftParas = spineRight ? pTosafot : pRashi;
      const rightTitle = spineRight
        ? 'רש"י (פנימי)'
        : (isMikraot ? 'תרגום אונקלוס' : 'תוספות (חיצוני)');
      const leftTitle = spineRight
        ? (isMikraot ? 'תרגום אונקלוס' : 'תוספות (חיצוני)')
        : 'רש"י (פנימי)';
      const mainTitle = isMikraot ? 'מקרא (חומש)' : 'גמרא (טקסט ראשי)';
      const leftClass = 'tok-frame-comm';
      const rightClass = 'tok-frame-comm';

      const gemaraWords = pGemara.reduce((sum, p) => sum + countWords(p.text), 0);
      const isGemaraShort = pGemara.length > 0 && gemaraWords < 45 && (leftParas.length > 0 || rightParas.length > 0);
      const lShapeCommentary = isGemaraShort
        ? (spineRight ? 'הרחבת רש"י ותוספות תחת הגמרא' : 'הרחבת תוספות ורש"י תחת הגמרא')
        : null;

      const html = this.buildTalmudPageHtml({
        pageIndex: pageIdx,
        isMikraot,
        spineRight,
        mainTitle,
        gemaraParas: pGemara,
        leftFlowId,
        leftTitle,
        leftClass,
        leftParas,
        rightFlowId,
        rightTitle,
        rightClass,
        rightParas,
        notesParas: pNotes,
        lShapeCommentary
      });

      const { widthPt, heightPt } = getDocDimensionsPt(doc);
      pages.push({
        pageIndex: pageIdx,
        gematriaNumber: gematria,
        widthPt,
        heightPt,
        htmlContent: html
      });
    }

    return pages;
  }

  /**
   * Paginates a single-flow prose document across multiple pages.
   */
  private static paginateProse(doc: MultiFlowDocumentState, minPages: number): PageDescriptor[] {
    const paragraphs = doc.flows.gemara || [];
    const chunks = partitionParagraphs(paragraphs, CAPACITY.proseWordsPerPage);
    const apparatuses = this.getActiveApparatuses(doc);
    const apparatusChunksMap: Record<string, StoryParagraph[][]> = {};
    let maxApparatusPages = 0;
    for (const app of apparatuses) {
      const flowParas = doc.flows[app.id] || [];
      if (flowParas.length > 0) {
        const ch = partitionParagraphs(flowParas, 55);
        apparatusChunksMap[app.id] = ch;
        maxApparatusPages = Math.max(maxApparatusPages, ch.length);
      }
    }

    const totalPages = Math.max(minPages, chunks.length, maxApparatusPages, 1);
    const pages: PageDescriptor[] = [];
    const { widthPt, heightPt } = getDocDimensionsPt(doc);

    for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
      const paras = chunks[pageIdx] || [];
      const gematria = toHebrewGematria(pageIdx + 1);
      const apparatusBandsHtml = this.renderMultiApparatusBandsHtml(doc, apparatuses, apparatusChunksMap, pageIdx);
      const isBlankOnly = paras.length === 1 && Boolean(paras[0].isBlankPage) && !paras[0].text?.trim() && !apparatusBandsHtml;

      const html = isBlankOnly
        ? `
        <div class="tok-page-content tok-page-blank" data-page-index="${pageIdx}" style="flex: 1; min-height: 0; position: relative; padding: 24px 28px; overflow: hidden;">
          <div class="tok-blank-page-notice" style="position: absolute; top: 50%; left: 0; right: 0; text-align: center; color: var(--tok-text-muted, #888); font-size: 11px; font-style: italic; opacity: 0.5;">[עמוד חלק]</div>
        </div>
      `
        : `
        <div class="tok-page-content" style="flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 24px 28px; overflow: hidden;">
          <div class="tok-interactive-frame tok-frame-main" data-frame-id="frame-main-${pageIdx}" data-flow-id="gemara" style="flex: 1; min-height: 0;">
            <div class="tok-frame-text tok-frame-gemara" style="font-size: 13.5px; line-height: 1.6; text-align: justify;">
              ${paras.map((p) => renderParagraphHtml(p, { fontSize: '13.5px', lineHeight: '1.6', textAlign: 'justify', grepRules: doc.grepRules, flowId: 'gemara' })).join('')}
            </div>
          </div>
          ${apparatusBandsHtml}
        </div>
      `;

      pages.push({
        pageIndex: pageIdx,
        gematriaNumber: gematria,
        widthPt,
        heightPt,
        htmlContent: html
      });
    }

    return pages;
  }

  /**
   * Returns configured footnote apparatuses or synthesizes a default apparatus when `notes` has paragraphs.
   */
  private static getActiveApparatuses(doc: MultiFlowDocumentState): FootnoteApparatusConfigData[] {
    if (doc.footnoteApparatuses && doc.footnoteApparatuses.length > 0) {
      return doc.footnoteApparatuses;
    }
    if (doc.flows.notes && doc.flows.notes.length > 0) {
      return [
        {
          id: 'notes',
          name: 'הערות שוליים',
          numbering_style: 'HebrewGematria',
          columns: 1,
          column_gap_pt: 12,
          max_height_ratio: 0.35,
          draw_separator_rule: true,
          separator_length_ratio: 0.33,
          font_family: 'Frank Ruhl Libre',
          font_size_pt: 9.5,
          line_height_pt: 13.0
        }
      ];
    }
    return [];
  }

  /**
   * Renders multi-apparatus footnote bands at the bottom of the page with separator rules
   * (main separator rule 33% width above first apparatus, shorter 18% rule between apparatuses)
   * and independent column count & typography per apparatus.
   */
  private static renderMultiApparatusBandsHtml(
    doc: MultiFlowDocumentState,
    apparatuses: FootnoteApparatusConfigData[],
    apparatusChunksMap: Record<string, StoryParagraph[][]>,
    pageIdx: number
  ): string {
    const activeBands: Array<{ app: FootnoteApparatusConfigData; paras: StoryParagraph[] }> = [];
    for (const app of apparatuses) {
      const paras = apparatusChunksMap[app.id]?.[pageIdx] || [];
      if (paras.length > 0) {
        activeBands.push({ app, paras });
      }
    }
    if (activeBands.length === 0) return '';

    return activeBands.map(({ app, paras }, idx) => {
      const isPrimaryBand = idx === 0;
      const ruleRatioPct = Math.round(((app.separator_length_ratio ?? (isPrimaryBand ? 0.33 : 0.18)) * 100));
      const ruleHeightPx = isPrimaryBand ? '1px' : '0.75px';
      const ornId = isPrimaryBand ? (doc.settings?.footnoteSeparatorOrnament || '').trim() : '';
      let separatorHtml = '';
      if (app.draw_separator_rule !== false) {
        if (ornId) {
          const aspect = getVectorOrnamentAspectRatio(ornId);
          const ornH = 11;
          const ornW = Math.round(Math.max(24, Math.min(180, ornH * aspect)) * 10) / 10;
          const svg = renderInlineOrnamentSvg(ornId, {
            className: 'tok-footnote-ornament-svg',
            width: `${ornW}pt`,
            height: `${ornH}pt`
          });
          separatorHtml = `<div class="tok-footnote-separator-rule tok-footnote-separator-ornament" data-apparatus-id="${app.id}" data-rule-tier="primary" data-ornament-id="${escHtml(ornId)}" style="display: flex; justify-content: flex-start; align-items: center; margin: 7px 0 4px; color: var(--tok-ink-rule, #333);">${svg}</div>`;
        } else {
          separatorHtml = `<div class="tok-footnote-separator-rule" data-apparatus-id="${app.id}" data-rule-tier="${isPrimaryBand ? 'primary' : 'inter-apparatus'}" style="width: ${ruleRatioPct}%; height: ${ruleHeightPx}; background: var(--tok-ink-rule, #333); margin: ${isPrimaryBand ? '8px' : '5px'} 0 4px auto;"></div>`;
        }
      }
      const cols = Math.max(1, app.columns || 1);
      const colStyle = cols > 1
        ? `column-count: ${cols}; column-gap: ${app.column_gap_pt || 12}pt;`
        : '';
      const fontSize = `${app.font_size_pt || 9.5}pt`;
      const lineHeight = app.line_height_pt ? `${app.line_height_pt}pt` : '1.42';
      const fontFamily = app.font_family ? `'${app.font_family}', serif` : undefined;

      return `
        <div class="tok-interactive-frame tok-frame-notes-box tok-apparatus-band"
             data-frame-id="frame-${app.id}-${pageIdx}"
             data-flow-id="${app.id}"
             data-apparatus-columns="${cols}"
             data-apparatus-numbering="${app.numbering_style}"
             style="flex: none; padding-top: 2px;">
          ${separatorHtml}
          <div class="tok-frame-text tok-frame-notes" style="font-size: ${fontSize}; line-height: ${lineHeight}; ${fontFamily ? `font-family: ${fontFamily}; ` : ''}${colStyle}text-align: justify; color: var(--tok-ink-soft);">
            ${paras.map((p) => renderParagraphHtml(p, { fontSize, lineHeight, fontFamily, textAlign: 'justify', grepRules: doc.grepRules, flowId: app.id })).join('')}
          </div>
        </div>
      `;
    }).join('\n');
  }

  /**
   * Paginates a book with main text and bottom running footnotes (supporting multi-apparatus).
   */
  private static paginateWithFootnotes(
    doc: MultiFlowDocumentState,
    minPages: number
  ): PageDescriptor[] {
    const mainParas = doc.flows.gemara || [];
    const mainChunks = partitionParagraphs(mainParas, 160);
    const apparatuses = this.getActiveApparatuses(doc);
    const apparatusChunksMap: Record<string, StoryParagraph[][]> = {};
    let maxApparatusPages = 0;

    for (const app of apparatuses) {
      const flowParas = doc.flows[app.id] || [];
      if (flowParas.length > 0) {
        const ch = partitionParagraphs(flowParas, 45 * Math.max(1, app.columns || 1));
        apparatusChunksMap[app.id] = ch;
        maxApparatusPages = Math.max(maxApparatusPages, ch.length);
      }
    }

    const totalPages = Math.max(minPages, Math.max(mainChunks.length, maxApparatusPages, 1));
    const pages: PageDescriptor[] = [];
    const { widthPt, heightPt } = getDocDimensionsPt(doc);

    for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
      const pMain = mainChunks[pageIdx] || [];
      const gematria = toHebrewGematria(pageIdx + 1);
      const apparatusBandsHtml = this.renderMultiApparatusBandsHtml(doc, apparatuses, apparatusChunksMap, pageIdx);

      const html = `
        <div class="tok-page-content" style="flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 24px 28px; overflow: hidden; gap: 6px;">
          <div class="tok-interactive-frame tok-frame-main" data-frame-id="frame-main-${pageIdx}" data-flow-id="gemara" style="flex: 1; min-height: 0;">
            <div class="tok-frame-text tok-frame-gemara" style="font-size: 13.5px; line-height: 1.6; text-align: justify;">
              ${pMain.map((p) => renderParagraphHtml(p, { fontSize: '13.5px', lineHeight: '1.6', textAlign: 'justify', grepRules: doc.grepRules, flowId: 'gemara' })).join('')}
            </div>
          </div>
          ${apparatusBandsHtml}
        </div>
      `;

      pages.push({
        pageIndex: pageIdx,
        gematriaNumber: gematria,
        widthPt,
        heightPt,
        htmlContent: html
      });
    }

    return pages;
  }

  /**
   * Builds the complete, interactive 3-column HTML layout for a Talmud page.
   */
  private static buildTalmudPageHtml(params: {
    pageIndex: number;
    isMikraot?: boolean;
    spineRight?: boolean;
    mainTitle?: string;
    gemaraParas: StoryParagraph[];
    leftFlowId: string;
    leftTitle: string;
    leftClass: string;
    leftParas: StoryParagraph[];
    rightFlowId: string;
    rightTitle: string;
    rightClass: string;
    rightParas: StoryParagraph[];
    notesParas: StoryParagraph[];
    lShapeCommentary: string | null;
  }): string {
    const {
      pageIndex,
      isMikraot = false,
      spineRight = true,
      mainTitle,
      gemaraParas,
      leftFlowId,
      leftTitle,
      leftClass,
      leftParas,
      rightFlowId,
      rightTitle,
      rightClass,
      rightParas,
      notesParas,
      lShapeCommentary
    } = params;

    const renderParas = (paras: StoryParagraph[]) =>
      paras.length > 0
        ? paras
            .map((p) => renderParagraphHtml(p, { textAlign: 'justify' }))
            .join('')
        : `<div style="font-size: 10px; color: var(--tok-text-muted); font-style: italic; text-align: center; padding-top: 20px;">[אין טקסט בעמוד זה]</div>`;

    if (isMikraot) {
      const rashiParas = spineRight ? rightParas : leftParas;
      const targumParas = spineRight ? leftParas : rightParas;
      const innerCol = `
        <div class="tok-interactive-frame tok-col-rashi" data-frame-id="frame-rashi-${pageIndex}" data-flow-id="rashi" style="display: flex; flex-direction: column; overflow: hidden;">
          <div class="tok-frame-label" style="font-size: 9.5px; font-weight: 700; text-align: center; border-bottom: 0.5px solid var(--tok-ink-rule); margin-bottom: 4px; padding-bottom: 2px;">רש"י (פנימי)</div>
          <div class="tok-frame-text tok-frame-comm" style="flex: 1; min-height: 0; overflow: hidden; font-size: 9.5px; line-height: 1.44;">${renderParas(rashiParas)}</div>
        </div>`;
      const primaryCol = `
        <div class="tok-interactive-frame tok-col-center" data-frame-id="frame-gemara-${pageIndex}" data-flow-id="gemara" style="display: flex; flex-direction: column; overflow: hidden; background: rgba(0,0,0,0.012); padding: 0 4px; border-radius: 2px;">
          <div class="tok-frame-label" style="font-size: 10.5px; font-weight: 800; text-align: center; border-bottom: 0.5px solid var(--tok-ink-rule); margin-bottom: 4px; padding-bottom: 2px;">${mainTitle || 'מקרא (חומש)'}</div>
          <div class="tok-frame-text tok-frame-gemara" style="flex: 1; min-height: 0; overflow: hidden; font-size: 13px; line-height: 1.55; font-weight: 600;">${renderParas(gemaraParas)}</div>
        </div>`;
      const targumCol = `
        <div class="tok-interactive-frame tok-col-targum" data-frame-id="frame-tosafot-${pageIndex}" data-flow-id="tosafot" style="display: flex; flex-direction: column; overflow: hidden;">
          <div class="tok-frame-label" style="font-size: 9.5px; font-weight: 700; text-align: center; border-bottom: 0.5px solid var(--tok-ink-rule); margin-bottom: 4px; padding-bottom: 2px;">תרגום אונקלוס</div>
          <div class="tok-frame-text tok-frame-comm" style="flex: 1; min-height: 0; overflow: hidden; font-size: 9.5px; line-height: 1.44;">${renderParas(targumParas)}</div>
        </div>`;
      const rambanCol = `
        <div class="tok-interactive-frame tok-col-outer" data-frame-id="frame-notes-${pageIndex}" data-flow-id="notes" style="display: flex; flex-direction: column; overflow: hidden;">
          <div class="tok-frame-label" style="font-size: 9.5px; font-weight: 700; text-align: center; border-bottom: 0.5px solid var(--tok-ink-rule); margin-bottom: 4px; padding-bottom: 2px;">רמב"ן (חיצוני)</div>
          <div class="tok-frame-text tok-frame-comm" style="flex: 1; min-height: 0; overflow: hidden; font-size: 9.5px; line-height: 1.44;">${renderParas(notesParas)}</div>
        </div>`;

      const colsHtml = spineRight
        ? `${innerCol}${primaryCol}${targumCol}${rambanCol}`
        : `${rambanCol}${targumCol}${primaryCol}${innerCol}`;
      const colTemplate = spineRight
        ? '1.05fr 1.55fr 0.95fr 0.85fr'
        : '0.85fr 0.95fr 1.55fr 1.05fr';

      return `
        <div class="tok-page-content" style="flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 22px 24px; overflow: hidden; gap: 8px;">
          <div class="tok-mikraot-grid" style="flex: 1; min-height: 0; display: grid; grid-template-columns: ${colTemplate}; column-gap: 10px; overflow: hidden;">
            ${colsHtml}
          </div>
        </div>
      `;
    }

    // Authentic traditional 4-line opening commentary bridge above the 3-column core.
    const showBridge = gemaraParas.length > 0 && rightParas.length > 0 && leftParas.length > 0;
    const bridgeRightHead = showBridge ? rightParas.slice(0, 1) : [];
    const bridgeLeftHead = showBridge ? leftParas.slice(0, 1) : [];
    const coreRightParas = showBridge && rightParas.length > 1 ? rightParas.slice(1) : rightParas;
    const coreLeftParas = showBridge && leftParas.length > 1 ? leftParas.slice(1) : leftParas;

    const bridgeHtml = showBridge ? `
      <div class="tok-talmud-bridge" data-bridge-lines="4" style="flex: none; display: grid; grid-template-columns: 1fr 1fr; column-gap: 12px; max-height: 58px; overflow: hidden; padding-bottom: 4px;">
        <div class="tok-interactive-frame tok-frame-bridge tok-col-right" data-frame-id="frame-right-bridge-${pageIndex}" data-flow-id="${rightFlowId}" style="overflow: hidden;">
          <div class="tok-frame-label" style="font-size: 9.5px; font-weight: 700; text-align: center; border-bottom: 0.5px solid var(--tok-ink-rule); margin-bottom: 2px;">${rightTitle}</div>
          <div class="tok-frame-text ${rightClass}" style="font-size: 9.5px; line-height: 1.38; overflow: hidden;">${renderParas(bridgeRightHead)}</div>
        </div>
        <div class="tok-interactive-frame tok-frame-bridge tok-col-left" data-frame-id="frame-left-bridge-${pageIndex}" data-flow-id="${leftFlowId}" style="overflow: hidden;">
          <div class="tok-frame-label" style="font-size: 9.5px; font-weight: 700; text-align: center; border-bottom: 0.5px solid var(--tok-ink-rule); margin-bottom: 2px;">${leftTitle}</div>
          <div class="tok-frame-text ${leftClass}" style="font-size: 9.5px; line-height: 1.38; overflow: hidden;">${renderParas(bridgeLeftHead)}</div>
        </div>
      </div>
    ` : '';

    return `
      <div class="tok-page-content" style="flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 22px 24px; overflow: hidden; gap: 6px;">
        ${bridgeHtml}
        <div class="tok-talmud-grid" style="flex: 1; min-height: 0; display: grid; grid-template-columns: 1.05fr 1.35fr 1.05fr; column-gap: 12px; row-gap: 6px; overflow: hidden;">
          <div class="tok-interactive-frame tok-col-right" data-frame-id="frame-right-${pageIndex}" data-flow-id="${rightFlowId}" style="display: flex; flex-direction: column; overflow: hidden;">
            ${showBridge ? '' : `<div class="tok-frame-label" style="font-size: 10px; font-weight: 700; text-align: center; border-bottom: 0.5px solid var(--tok-ink-rule); margin-bottom: 4px; padding-bottom: 2px;">${rightTitle}</div>`}
            <div class="tok-frame-text ${rightClass}" style="flex: 1; min-height: 0; overflow: hidden; font-size: 10px; line-height: 1.48;">
              ${renderParas(coreRightParas)}
            </div>
          </div>

          <div class="tok-interactive-frame tok-col-center" data-frame-id="frame-gemara-${pageIndex}" data-flow-id="gemara" style="display: flex; flex-direction: column; overflow: hidden; background: rgba(0,0,0,0.012); padding: 0 4px; border-radius: 2px;">
            <div class="tok-frame-label" style="font-size: 11px; font-weight: 800; text-align: center; border-bottom: 0.5px solid var(--tok-ink-rule); margin-bottom: 4px; padding-bottom: 2px;">
              ${mainTitle || 'גמרא (טקסט ראשי)'}
            </div>
            <div class="tok-frame-text tok-frame-gemara" style="flex: 1; min-height: 0; overflow: hidden; font-size: 13.5px; line-height: 1.55; font-weight: 600;">
              ${renderParas(gemaraParas)}
            </div>
          </div>

          <div class="tok-interactive-frame tok-col-left" data-frame-id="frame-left-${pageIndex}" data-flow-id="${leftFlowId}" style="display: flex; flex-direction: column; overflow: hidden;">
            ${showBridge ? '' : `<div class="tok-frame-label" style="font-size: 10px; font-weight: 700; text-align: center; border-bottom: 0.5px solid var(--tok-ink-rule); margin-bottom: 4px; padding-bottom: 2px;">${leftTitle}</div>`}
            <div class="tok-frame-text ${leftClass}" style="flex: 1; min-height: 0; overflow: hidden; font-size: 10px; line-height: 1.48;">
              ${renderParas(coreLeftParas)}
            </div>
          </div>
        </div>

        ${lShapeCommentary ? `
          <div class="tok-talmud-expansion tok-lshape-box" data-expansion-mode="half" style="flex: none; display: grid; grid-template-columns: 1fr 1fr; column-gap: 12px; border-top: 0.5px dashed var(--tok-ink-rule); padding-top: 4px; font-size: 9.5px; color: var(--tok-ink-soft);">
            <div style="text-align: center; font-weight: 700;">${rightTitle} (המשך)</div>
            <div style="text-align: center; font-weight: 700;">${leftTitle} — צורת הדף</div>
          </div>
        ` : ''}

        ${notesParas.length > 0 ? `
          <div class="tok-interactive-frame tok-col-notes" data-frame-id="frame-notes-${pageIndex}" data-flow-id="notes" style="flex: none; max-height: 90px; border-top: 0.75px solid var(--tok-ink-rule); padding-top: 4px; overflow: hidden;">
            <div class="tok-frame-text tok-frame-notes" style="font-size: 9px; line-height: 1.4; color: var(--tok-ink-rule);">
              ${notesParas.map((p) => `<span data-para-id="${p.id}" style="margin-inline-end: 12px; display: inline-block;">${p.text}</span>`).join('')}
            </div>
          </div>
        ` : ''}
      </div>
    `;
  }
  private static renderCustomFlowsHtml(doc: MultiFlowDocumentState, pageIndex: number): string {
    if (!doc.customFlowMetadata) return '';
    const items: string[] = [];
    for (const [flowId, meta] of Object.entries(doc.customFlowMetadata)) {
      const paras = doc.flows[flowId] || [];
      if (paras.length === 0) continue;

      if (meta.placement === 'split-edges') {
        const half = Math.ceil(paras.length / 2);
        const rightParas = paras.slice(0, half);
        const leftParas = paras.slice(half);

        const renderHalf = (halfParas: StoryParagraph[], side: 'right' | 'left') => `
          <div class="tok-interactive-frame tok-col-split-${side}"
               data-frame-id="frame-${flowId}-${side}-${pageIndex}"
               data-flow-id="${flowId}"
               data-layer-id="text-commentary"
               style="position: absolute; ${side}: 8pt; top: 40pt; width: 62pt; max-height: 570pt; overflow: hidden; background: rgba(0,0,0,0.015); border-${side === 'right' ? 'left' : 'right'}: 1px dashed ${meta.color}66; padding: 4px 6px;">
            <div class="tok-frame-label" style="font-size: 9.5px; font-weight: 700; color: ${meta.color}; text-align: center; border-bottom: 0.5px solid var(--tok-ink-rule); margin-bottom: 3px; padding-bottom: 1px;">
              ${meta.name} (${side === 'right' ? 'טור ימין' : 'טור שמאל'})
            </div>
            <div class="tok-frame-text" style="font-size: 9.5px; line-height: 1.42; color: var(--tok-ink);">
              ${halfParas.map((p) => `<p data-para-id="${p.id}" style="margin: 0 0 0.45em; text-align: justify;">${p.text || '&nbsp;'}</p>`).join('')}
            </div>
          </div>
        `;

        items.push(renderHalf(rightParas, 'right'));
        items.push(renderHalf(leftParas, 'left'));
      } else if (meta.placement === 'bottom') {
        items.push(`
          <div class="tok-interactive-frame tok-custom-bottom-flow"
               data-frame-id="frame-${flowId}-bottom-${pageIndex}"
               data-flow-id="${flowId}"
               data-layer-id="text-commentary"
               style="flex: none; border-top: 1px solid ${meta.color}88; padding: 4px 6px; margin-top: 4px; overflow: hidden; max-height: 85pt;">
            <div class="tok-frame-label" style="font-size: 9.5px; font-weight: 700; color: ${meta.color}; margin-bottom: 2px;">
              ${meta.name}
            </div>
            <div class="tok-frame-text" style="font-size: 9px; line-height: 1.38; color: var(--tok-ink);">
              ${paras.map((p) => `<span data-para-id="${p.id}" style="margin-inline-end: 10px; display: inline-block;">${p.text}</span>`).join('')}
            </div>
          </div>
        `);
      } else {
        items.push(`
          <div class="tok-interactive-frame tok-custom-margin-flow"
               data-frame-id="frame-${flowId}-margin-${pageIndex}"
               data-flow-id="${flowId}"
               data-layer-id="text-commentary"
               style="position: absolute; right: 10pt; top: 45pt; width: 65pt; overflow: hidden; padding: 4px; border: 1px dashed ${meta.color}66;">
            <div class="tok-frame-label" style="font-size: 9.5px; font-weight: 700; color: ${meta.color}; text-align: center; margin-bottom: 2px;">
              ${meta.name}
            </div>
            <div class="tok-frame-text" style="font-size: 9.5px; line-height: 1.4;">
              ${paras.map((p) => `<p data-para-id="${p.id}" style="margin: 0 0 0.45em;">${p.text}</p>`).join('')}
            </div>
          </div>
        `);
      }
    }
    return items.join('\n');
  }
}
