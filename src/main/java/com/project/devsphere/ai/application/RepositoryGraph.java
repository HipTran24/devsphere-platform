package com.project.devsphere.ai.application;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Pattern;

/** Per-commit inventory. Edges are candidate references, not proof of runtime calls. No source bodies. */
record RepositoryGraph(List<Node> files, int excluded, int lines, int testFiles, int symbols, int links,
                       boolean truncated, Map<String, Integer> languages, Map<String, Integer> exclusions) {
    record Symbol(String name, int line) {}
    record Reference(String symbol, int line, String target, int declaration) {}
    record Node(String path, int lines, List<Symbol> definitions, List<Reference> references) {}
    record Focus(String path, int lines, int incoming, int outgoing, List<Symbol> definitions) {}
    record CrossReference(String file, int line, String peer, int peerLine) {}
    private record Definition(String path, Symbol symbol) {}
    private static final int MAX_SYMBOLS = 40_000;
    private static final int MAX_LINKS = 60_000;
    private static final Pattern TEST = Pattern.compile("(?i)(^|/)(__tests__|tests?|spec)/|(?:test|tests|spec)\\.[a-z]+$|/test_[^/]+$");
    private static final Set<String> CODE = Set.of("java","kt","kts","scala","js","jsx","ts","tsx","mjs","cjs",
            "vue","svelte","py","rb","go","rs","php","cs","swift","c","cpp","h","hpp","dart");
    private static final Pattern DECLARATION = Pattern.compile(
            "\\b(?:class|interface|record|enum|struct|trait|type|function|def|fn|fun|func|protocol|object)\\s+([A-Za-z_$][\\w$]{1,99})"
            + "|\\b(?:const|let|var)\\s+([a-zA-Z_$][\\w$]{1,99})\\s*=\\s*(?:async\\s+)?(?:function\\b|\\([^)]{0,300}\\)\\s*=>)"
            + "|^\\s*(?!(?:throw|new|return|else|case)\\b)(?:(?:public|private|protected|static|final|abstract|async|synchronized|override)\\s+){0,8}"
            + "[\\w$<>.,?\\[\\]]{1,120}\\s+([a-zA-Z_$][\\w$]{1,99})\\s*\\(");
    private static final Pattern IDENT = Pattern.compile("[a-zA-Z_$][\\w$]{1,99}");
    private static final Pattern LITERALS = Pattern.compile("\"(?:[^\"\\\\]++|\\\\.)*+\"|'(?:[^'\\\\]++|\\\\.)*+'|//.*$|/\\*.*?\\*/");
    private static final Set<String> KEYWORDS = Set.of("if","else","for","return","throw","new","while","switch","try","catch","super","this");

    static RepositoryGraph build(List<RepositorySourceIndex.SourceFile> files, Map<String, Integer> exclusions) {
        var languages = new TreeMap<String, Integer>();
        var declarations = new HashMap<String, Definition>();
        var duplicates = new HashSet<String>();
        var nodes = new ArrayList<Node>();
        int lines = 0, tests = 0, symbols = 0, links = 0;
        boolean truncated = false;
        for (var file : files) {
            String path = file.path();
            String extension = extension(path);
            languages.merge(extension, 1, Integer::sum);
            if (TEST.matcher(path).find()) tests++;
            int number = 0;
            var definitions = new ArrayList<Symbol>();
            for (var it = file.text().lines().iterator(); it.hasNext();) {
                String line = it.next();
                number++;
                if (!CODE.contains(extension)) continue;
                if (line.length() > 4096 || symbols >= MAX_SYMBOLS) { truncated = true; continue; }
                var match = DECLARATION.matcher(strip(line));
                while (match.find()) {
                    if (symbols >= MAX_SYMBOLS) { truncated = true; break; }
                    String name = match.group(1) != null ? match.group(1) : match.group(2) != null ? match.group(2) : match.group(3);
                    if (KEYWORDS.contains(name)) continue;
                    Symbol symbol = new Symbol(name, number);
                    definitions.add(symbol);
                    symbols++;
                    if (declarations.putIfAbsent(name, new Definition(path, symbol)) != null) duplicates.add(name);
                }
            }
            lines += number;
            nodes.add(new Node(path, number, definitions, new ArrayList<>()));
        }
        // Never choose an arbitrary target for overloaded methods or duplicate names.
        declarations.keySet().removeAll(duplicates);
        for (int i = 0; i < files.size(); i++) {
            var file = files.get(i);
            if (!CODE.contains(extension(file.path()))) continue;
            var seen = new HashSet<String>();
            int lineNo = 0;
            for (var it = file.text().lines().iterator(); it.hasNext();) {
                String line = it.next();
                lineNo++;
                if (line.length() > 4096) continue;
                if (links >= MAX_LINKS) { truncated = true; break; }
                var match = IDENT.matcher(strip(line));
                while (match.find() && links < MAX_LINKS) {
                    String name = match.group();
                    Definition target = declarations.get(name);
                    if (target == null || target.path().equals(file.path()) || !seen.add(name)) continue;
                    nodes.get(i).references().add(new Reference(name, lineNo, target.path(), target.symbol().line()));
                    links++;
                }
            }
        }
        return new RepositoryGraph(nodes, exclusions.values().stream().mapToInt(Integer::intValue).sum(),
                lines, tests, symbols, links, truncated, languages, exclusions);
    }

    private static String extension(String path) {
        int dot = path.lastIndexOf('.');
        String suffix = dot > path.lastIndexOf('/') ? path.substring(dot + 1).toLowerCase(Locale.ROOT) : "";
        return suffix.matches("[a-z0-9]{1,10}") ? suffix : "other";
    }

    private static String strip(String line) {
        String trimmed = line.stripLeading();
        if (trimmed.startsWith("#") || trimmed.startsWith("*") || trimmed.startsWith("/*")) return "";
        return LITERALS.matcher(trimmed).replaceAll(" ");
    }

    List<Focus> keyFiles() {
        var incoming = new HashMap<String, Integer>();
        for (Node node : files) {
            node.references().stream().map(Reference::target).distinct().forEach(target -> incoming.merge(target, 1, Integer::sum));
        }
        return files.stream().filter(node -> CODE.contains(extension(node.path())))
                .map(node -> new Focus(node.path(), node.lines(), incoming.getOrDefault(node.path(), 0),
                        node.references().size(), node.definitions().stream().limit(4).toList()))
                .sorted(Comparator.comparingInt((Focus f) -> f.incoming() + f.outgoing()).reversed()
                        .thenComparing(Comparator.comparingInt(Focus::lines).reversed()).thenComparing(Focus::path))
                .limit(10).toList();
    }

    // Summarize every eligible file before sampling evidence for the provider.
    private Map<String, Object> structure() {
        var folders = new TreeMap<String, Integer>();
        var edges = new HashMap<String, Map<String, Integer>>();
        var reciprocal = new ArrayList<CrossReference>();
        int pairs = 0;
        for (Node file : files) {
            int slash = file.path().indexOf('/');
            String folder = slash < 0 ? "." : file.path().substring(0, slash);
            folders.merge(folder, 1, Integer::sum);
            var targets = new HashMap<String, Integer>();
            edges.put(file.path(), targets);
            for (Reference ref : file.references()) {
                if (targets.putIfAbsent(ref.target(), ref.line()) != null) continue;
                Integer back = edges.getOrDefault(ref.target(), Map.of()).get(file.path());
                if (back != null) {
                    pairs++;
                    if (reciprocal.size() < 6) reciprocal.add(new CrossReference(file.path(),ref.line(),ref.target(),back));
                }
            }
        }
        return Map.of("possibleReciprocalPairs",pairs,"examples",reciprocal,"folderCount",folders.size(),
                "largestFolders",folders.entrySet().stream().sorted(Map.Entry.<String,Integer>comparingByValue().reversed())
                        .limit(12).map(e -> Map.of("folder",e.getKey(),"files",e.getValue())).toList());
    }

    Map<String, Object> overview() {
        return Map.of("lines", lines, "testFilesByName", testFiles, "symbols", symbols, "possibleLinks", links,
                "structure", structure(), "graphTruncated", truncated, "exclusions", exclusions, "keyFiles", keyFiles(),
                "fileTypes", languages.entrySet().stream().sorted(Map.Entry.<String,Integer>comparingByValue().reversed()).limit(16)
                        .map(e -> Map.of("extension", e.getKey(), "count", e.getValue())).toList());
    }
}
