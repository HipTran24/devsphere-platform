package com.project.devsphere.gantt;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.text.Normalizer;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType0Font;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.IndexedColors;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import tools.jackson.databind.JsonNode;

final class ProjectReportExport {
    record Row(String label, Object value) {}
    record Section(String title, List<Row> rows) {}
    record Document(String type, LocalDate start, LocalDate end, List<Section> sections) {
        String title() { return "DevSphere " + type + " report"; }
        String filename(String format) { return "devsphere-" + type.toLowerCase(Locale.ROOT) + "-" + start + "." + format; }
    }

    private static final DateTimeFormatter TIMESTAMP = DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm 'UTC'");
    private static final String FONT = "/net/sf/jasperreports/fonts/dejavu/DejaVuSans.ttf";

    private ProjectReportExport() {}

    static Document client(ProjectReportStore.ClientReport report) {
        List<Section> sections = new ArrayList<>();
        sections.add(new Section("Client publication", List.of(
                new Row("Published", publishedAt(report.publishedAt())), new Row("Client summary", report.summary()))));
        if (report.forecast() != null) sections.add(forecast(report.forecast()));
        return new Document(type(report.type()), report.periodStart(), report.periodEnd(), sections);
    }

    static Document manager(ProjectReportStore.Report report) {
        var content = report.content();
        var period = content.period();
        var facts = content.facts();
        var schedule = facts.path("schedule");
        var notes = content.text();
        List<Section> sections = new ArrayList<>();
        sections.add(new Section("Internal publication", List.of(
                new Row("Published", publishedAt(report.publishedAt())), new Row("Report period", period.label()),
                new Row("Shared with Client", report.visibleToClient() ? "Yes" : "No"),
                new Row("Summary", notes.summary()), new Row("Risks and blockers", notes.risks()),
                new Row("Follow-up", notes.followUp()))));
        sections.add(new Section("Schedule", List.of(
                new Row("Snapshot", facts.path("asOf").asText("Unavailable")),
                new Row("Committed deadline", schedule.path("committedDeadline").asText("Unavailable")),
                new Row("Baseline finish", schedule.path("baseline").asText("Unavailable")),
                new Row("Forecast finish", datedValue(schedule.path("forecast"), schedule.path("partial").asBoolean())))));
        sections.add(new Section("Approved tasks and bugs", tableRows(facts.path("approved"), "key", "title", "at")));
        sections.add(new Section("Completed sprints (done / committed points / carried items)",
                tableRows(facts.path("sprints"), "name", "points", "committed", "carried")));
        sections.add(new Section("Active alerts", tableRows(facts.path("alerts"), "kind", "key", "title")));
        List<Row> history = new ArrayList<>();
        schedule.path("history").forEach(point -> history.add(new Row("v" + point.path("number").asText(),
                datedValue(point.path("date"), point.path("partial").asBoolean()))));
        sections.add(new Section("Forecast history", history));
        if (report.visibleToClient()) sections.add(new Section("Client publication", List.of(new Row("Client summary", report.clientSummary()))));
        if (report.clientForecast() != null) sections.add(forecast(report.clientForecast()));
        return new Document(type(period.type()), LocalDate.ofEpochDay(period.start()), LocalDate.ofEpochDay(period.end()), sections);
    }

    private static List<Row> tableRows(JsonNode source, String label, String... fields) {
        if (!source.isArray()) return List.of(new Row("Status", "Unavailable"));
        List<Row> rows = new ArrayList<>();
        source.forEach(entry -> {
            List<String> values = new ArrayList<>();
            for (String field : fields) values.add(entry.path(field).asText("Unavailable"));
            rows.add(new Row(entry.path(label).asText("—"), String.join(" / ", values)));
        });
        return rows;
    }

    private static String datedValue(JsonNode node, boolean partial) {
        return node.asText("Unavailable") + (partial ? " (partial Forecast)" : "");
    }

    private static Section forecast(ProjectReportStore.SharedForecast forecast) {
        return new Section("Shared Forecast", List.of(
                new Row("Before (v" + forecast.before().version() + ")", forecastDate(forecast.before())),
                new Row("After (v" + forecast.after().version() + ")", forecastDate(forecast.after())),
                new Row("Forecast difference (days)", forecast.differenceDays()),
                new Row("Direction", forecast.differenceDays() == 0 ? "No change"
                        : forecast.differenceDays() > 0 ? "Later" : "Earlier")));
    }

    private static String forecastDate(ProjectReportStore.ForecastPoint point) {
        return point.date() + (point.partial() ? " (partial Forecast)" : "");
    }

    private static String type(String value) {
        return value.substring(0, 1).toUpperCase(Locale.ROOT) + value.substring(1);
    }

    private static String publishedAt(OffsetDateTime at) {
        return TIMESTAMP.format(at.withOffsetSameInstant(ZoneOffset.UTC));
    }

    private static List<Row> visibleRows(Section section) {
        return section.rows().isEmpty() ? List.of(new Row("Status", "None")) : section.rows();
    }

    static byte[] xlsx(Document document) throws IOException {
        try (var workbook = new XSSFWorkbook(); var output = new ByteArrayOutputStream()) {
            var sheet = workbook.createSheet("Report");
            sheet.setColumnWidth(0, 34 * 256);
            sheet.setColumnWidth(1, 82 * 256);
            var header = workbook.createCellStyle();
            var bold = workbook.createFont();
            bold.setBold(true);
            bold.setColor(IndexedColors.DARK_BLUE.getIndex());
            header.setFont(bold);
            var wrap = workbook.createCellStyle();
            wrap.setWrapText(true);
            var title = sheet.createRow(0).createCell(0);
            title.setCellValue(document.title());
            title.setCellStyle(header);
            int index = 1;
            for (Row row : List.of(new Row("Period start", document.start()), new Row("Period end", document.end()))) {
                writeRow(sheet.createRow(index++), row, wrap);
            }
            sheet.createFreezePane(0, index);
            for (Section section : document.sections()) {
                var heading = sheet.createRow(++index).createCell(0);
                heading.setCellValue(section.title());
                heading.setCellStyle(header);
                index++;
                for (Row row : visibleRows(section)) writeRow(sheet.createRow(index++), row, wrap);
            }
            workbook.write(output);
            return output.toByteArray();
        }
    }

    private static void writeRow(org.apache.poi.ss.usermodel.Row target, Row row, CellStyle wrap) {
        var label = target.createCell(0);
        label.setCellValue(cellText(row.label()));
        label.setCellStyle(wrap);
        var value = target.createCell(1);
        value.setCellStyle(wrap);
        if (row.value() instanceof Number number) {
            value.setCellValue(number.doubleValue());
        } else {
            String text = cellText(row.value());
            value.setCellValue(text);
            int lines = text.lines().mapToInt(line -> Math.max(1, (line.length() + 74) / 75)).sum();
            target.setHeightInPoints(Math.min(405, Math.max(16, lines * 15)));
        }
    }

    private static String cellText(Object value) {
        if (value == null) return "";
        String text = value.toString().replaceAll("[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\uFFFE\\uFFFF]", "");
        return text.length() <= 32_767 ? text : text.substring(0, text.offsetByCodePoints(0, 16_383)) + "…";
    }

    static byte[] pdf(Document document) throws IOException {
        try (var pdf = new PDDocument(); var output = new ByteArrayOutputStream();
                InputStream source = ProjectReportExport.class.getResourceAsStream(FONT)) {
            if (source == null) throw new IOException("Packaged Report font is missing");
            var font = PDType0Font.load(pdf, source);
            pdf.getDocumentInformation().setTitle(document.title());
            try (var page = new PdfPages(pdf, font, document.title())) {
                page.paragraph(document.start() + " to " + document.end(), 11);
                for (Section section : document.sections()) {
                    page.heading(section.title());
                    for (Row row : visibleRows(section)) {
                        page.paragraph(row.label() + ": " + (row.value() == null ? "" : row.value()), 10);
                    }
                }
            }
            pdf.save(output);
            return output.toByteArray();
        }
    }

    private static final class PdfPages implements AutoCloseable {
        private static final float MARGIN = 46;
        private static final float WIDTH = PDRectangle.A4.getWidth() - 2 * MARGIN;
        private final PDDocument document;
        private final PDType0Font font;
        private final String title;
        private final Map<Integer, String> glyphs = new HashMap<>();
        private final Map<String, Float> widths = new HashMap<>();
        private PDPageContentStream stream;
        private float y;

        PdfPages(PDDocument document, PDType0Font font, String title) throws IOException {
            this.document = document;
            this.font = font;
            this.title = title;
            newPage();
        }

        private void newPage() throws IOException {
            close();
            var page = new PDPage(PDRectangle.A4);
            document.addPage(page);
            stream = new PDPageContentStream(document, page);
            y = PDRectangle.A4.getHeight() - MARGIN;
            line(title, 17);
            line("Page " + document.getNumberOfPages(), 9);
            y -= 8;
        }

        void heading(String title) throws IOException {
            if (y < MARGIN + 64) newPage();
            y -= 10;
            paragraph(title, 13);
        }

        void paragraph(String value, float size) throws IOException {
            for (String source : Normalizer.normalize(value, Normalizer.Form.NFC).split("\\R", -1)) {
                StringBuilder buffer = new StringBuilder();
                float width = 0;
                for (int offset = 0; offset < source.length();) {
                    int point = source.codePointAt(offset);
                    offset += Character.charCount(point);
                    String glyph = glyphs.computeIfAbsent(point, this::printableGlyph);
                    Float units = widths.get(glyph);
                    if (units == null) {
                        units = font.getStringWidth(glyph);
                        widths.put(glyph, units);
                    }
                    float nextWidth = units * size / 1000;
                    if (width + nextWidth > WIDTH) {
                        int space = buffer.lastIndexOf(" ");
                        if (space > 0) {
                            write(buffer.substring(0, space), size);
                            buffer.delete(0, space + 1);
                        } else {
                            write(buffer.toString(), size);
                            buffer.setLength(0);
                        }
                        width = font.getStringWidth(buffer.toString()) * size / 1000;
                    }
                    buffer.append(glyph);
                    width += nextWidth;
                }
                write(buffer.toString(), size);
            }
        }

        private String printableGlyph(int point) {
            if (Character.isISOControl(point)) return " ";
            String glyph = Character.toString(point);
            try {
                font.encode(glyph);
                return glyph;
            } catch (IOException | IllegalArgumentException exception) {
                return "�";
            }
        }

        private void write(String value, float size) throws IOException {
            if (y < MARGIN + size) newPage();
            line(value, size);
        }

        private void line(String value, float size) throws IOException {
            stream.beginText();
            stream.setFont(font, size);
            stream.newLineAtOffset(MARGIN, y);
            stream.showText(value);
            stream.endText();
            y -= size + 5;
        }

        @Override
        public void close() throws IOException {
            if (stream != null) {
                var current = stream;
                stream = null;
                current.close();
            }
        }
    }
}
