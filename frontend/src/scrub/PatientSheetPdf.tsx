import {
  Document,
  Image,
  Page,
  StyleSheet,
  Text,
  View,
  pdf,
} from "@react-pdf/renderer";

const ink = "#141414";
const muted = "#6b6b6b";
const soap = "#3d8fd1";
const chick = "#f2d15a";
const line = "#e8e8e8";

const styles = StyleSheet.create({
  page: {
    paddingTop: 40,
    paddingBottom: 48,
    paddingHorizontal: 44,
    fontFamily: "Helvetica",
    fontSize: 10.5,
    color: ink,
    backgroundColor: "#ffffff",
  },
  hero: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    marginBottom: 10,
  },
  logo: {
    width: 56,
    height: 38,
    objectFit: "contain",
  },
  brandBlock: {
    flexDirection: "column",
    justifyContent: "center",
    flexGrow: 1,
  },
  brand: {
    fontFamily: "Helvetica-Bold",
    fontSize: 11,
    color: soap,
    letterSpacing: 0.6,
    textTransform: "uppercase",
    marginBottom: 2,
  },
  docTitle: {
    fontFamily: "Helvetica-Bold",
    fontSize: 22,
    color: ink,
    letterSpacing: -0.3,
  },
  accentBar: {
    height: 4,
    backgroundColor: soap,
    borderRadius: 2,
    marginTop: 10,
    marginBottom: 0,
  },
  accentTip: {
    width: 36,
    height: 4,
    backgroundColor: chick,
    borderRadius: 2,
    marginTop: 0,
    marginBottom: 16,
  },
  subtitle: {
    fontSize: 9.5,
    color: muted,
    marginBottom: 20,
  },
  section: {
    marginBottom: 16,
  },
  heading: {
    fontFamily: "Helvetica-Bold",
    fontSize: 12,
    color: soap,
    marginBottom: 6,
    letterSpacing: 0.2,
  },
  body: {
    fontSize: 10.5,
    lineHeight: 1.45,
    color: ink,
  },
  footer: {
    position: "absolute",
    left: 44,
    right: 44,
    bottom: 28,
    flexDirection: "row",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderTopColor: line,
    paddingTop: 8,
  },
  footerText: {
    fontSize: 8,
    color: muted,
  },
});

type Section = { title: string; body: string };

function parseSections(sheet: string): Section[] {
  const trimmed = sheet.trim();
  if (!trimmed) return [];
  if (!/^##\s+/m.test(trimmed)) {
    return [{ title: "Visit Summary", body: trimmed }];
  }
  return trimmed
    .split(/^##\s+/m)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const nl = part.indexOf("\n");
      if (nl < 0) return { title: part, body: "" };
      return {
        title: part.slice(0, nl).trim(),
        body: part.slice(nl + 1).trim(),
      };
    });
}

function PatientSheetDoc({
  sheet,
  logoSrc,
  savedAt,
}: {
  sheet: string;
  logoSrc: string;
  savedAt: string;
}) {
  const sections = parseSections(sheet);
  return (
    <Document
      title="Preen Visit Summary"
      author="Preen"
      subject="Preen Visit Summary"
    >
      <Page size="LETTER" style={styles.page}>
        <View style={styles.hero}>
          <Image src={logoSrc} style={styles.logo} />
          <View style={styles.brandBlock}>
            <Text style={styles.brand}>Preen</Text>
            <Text style={styles.docTitle}>Visit Summary</Text>
          </View>
        </View>
        <View style={styles.accentBar} />
        <View style={styles.accentTip} />
        <Text style={styles.subtitle}>Drafted on your device</Text>
        {sections.map((s) => (
          <View key={s.title} style={styles.section} wrap={false}>
            <Text style={styles.heading}>{s.title}</Text>
            <Text style={styles.body}>
              {s.body && !/^(none\s+noted\.?|n\/?a|—|-|–)?$/i.test(s.body.trim())
                ? s.body.replace(/\bnone noted\b/gi, "Not noted")
                : "Not noted."}
            </Text>
          </View>
        ))}
        <View style={styles.footer} fixed>
          <Text style={styles.footerText}>Preen · identifiers restored only on this device</Text>
          <Text style={styles.footerText}>{savedAt}</Text>
        </View>
      </Page>
    </Document>
  );
}

export async function patientSheetPdfUrl(sheet: string): Promise<string> {
  const savedAt = new Date().toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const logoSrc = `${window.location.origin}/preen-logo.png`;
  const blob = await pdf(
    <PatientSheetDoc sheet={sheet} logoSrc={logoSrc} savedAt={savedAt} />,
  ).toBlob();
  return URL.createObjectURL(blob);
}

export async function downloadPatientSheetPdf(sheet: string): Promise<void> {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const url = await patientSheetPdfUrl(sheet);
  const a = document.createElement("a");
  a.href = url;
  a.download = `preen-visit-summary-${stamp}.pdf`;
  a.click();
  URL.revokeObjectURL(url);
}
