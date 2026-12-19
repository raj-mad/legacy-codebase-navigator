import type { Analyzer } from "./analyzer.js";
import type { Component } from "../types.js";

// Starter analyzer: line-based regex heuristics for Spring-style Java.
// Known gaps: multi-line annotations, SQL text blocks, XML-configured
// wiring, MyBatis mappers. Replace with a real parser (tree-sitter) later.

const CLASS_ANNOTATIONS: Record<string, Component["kind"]> = {
  RestController: "controller",
  Controller: "controller",
  Service: "service",
  Repository: "repository",
  Entity: "entity",
  Component: "other",
};

const HTTP_ANNOTATIONS: Record<string, string> = {
  GetMapping: "GET",
  PostMapping: "POST",
  PutMapping: "PUT",
  DeleteMapping: "DELETE",
  PatchMapping: "PATCH",
};

const LISTENERS: Record<string, string> = {
  JmsListener: "jms",
  KafkaListener: "kafka",
  RabbitListener: "rabbitmq",
  SqsListener: "sqs",
};

const firstString = (s: string) => /"([^"]*)"/.exec(s)?.[1];

function joinPath(...parts: string[]): string {
  const cleaned = parts.map((p) => p.replace(/^\/+|\/+$/g, "")).filter(Boolean);
  return "/" + cleaned.join("/");
}

export const javaAnalyzer: Analyzer = {
  language: "java",
  extensions: [".java"],

  analyze(file, b) {
    const lines = file.text.split(/\r?\n/);
    const ref = (i: number) => ({ file: file.relPath, line: i + 1 });

    let currentClass: string | undefined;
    let pendingKind: Component["kind"] | undefined;
    let pendingTable: string | undefined;
    let pendingBase: string | undefined;
    let basePath = "";
    let pendingMapping: { method: string; path: string; line: number } | undefined;

    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      if (!t || t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")) continue;

      const ann = /^@(\w+)\s*(?:\((.*)\))?/.exec(t);
      if (ann) {
        const name = ann[1];
        const args = ann[2] ?? "";

        if (CLASS_ANNOTATIONS[name]) pendingKind = CLASS_ANNOTATIONS[name];
        if (name === "Table") pendingTable = /name\s*=\s*"([^"]+)"/.exec(args)?.[1];

        if (name === "RequestMapping") {
          if (!currentClass) {
            pendingBase = firstString(args) ?? "";
          } else {
            pendingMapping = {
              method: /RequestMethod\.(\w+)/.exec(args)?.[1] ?? "ANY",
              path: firstString(args) ?? "",
              line: i,
            };
          }
        }
        if (HTTP_ANNOTATIONS[name]) {
          pendingMapping = {
            method: HTTP_ANNOTATIONS[name],
            path: firstString(args) ?? "",
            line: i,
          };
        }

        if (LISTENERS[name]) {
          const dest =
            /(?:destination|topics|queues|value)\s*=\s*"([^"]+)"/.exec(args)?.[1] ??
            firstString(args);
          if (dest) {
            b.messaging.push({
              id: b.id("msg"),
              role: "consumer",
              technology: LISTENERS[name],
              destination: dest,
              ref: ref(i),
            });
          }
        }

        if (name === "Procedure") {
          const proc =
            /(?:procedureName|name|value)\s*=\s*"([^"]+)"/.exec(args)?.[1] ??
            firstString(args);
          if (proc) {
            b.dataAccess.push({
              id: b.id("data"),
              kind: "stored-procedure",
              target: proc,
              operation: "call",
              ref: ref(i),
            });
          }
        }
        continue;
      }

      // Class declaration (top-level only for this starter)
      const cls = /\b(?:class|interface|enum)\s+(\w+)/.exec(t);
      if (cls && !currentClass) {
        currentClass = cls[1];
        basePath = pendingBase ?? "";
        if (pendingKind) {
          b.components.push({
            id: b.id("cmp"),
            name: currentClass,
            kind: pendingKind,
            language: "java",
            ref: ref(i),
          });
          if (pendingKind === "entity") {
            b.dataAccess.push({
              id: b.id("data"),
              kind: "jpa-entity",
              target: pendingTable ?? currentClass,
              operation: "unknown",
              ref: ref(i),
            });
          }
        }
        pendingKind = undefined;
        pendingTable = undefined;
        pendingBase = undefined;
        continue;
      }

      // Handler method following a mapping annotation
      if (pendingMapping) {
        const m = /\b(\w+)\s*\(/.exec(t);
        if (m) {
          b.endpoints.push({
            id: b.id("ep"),
            method: pendingMapping.method,
            path: joinPath(basePath, pendingMapping.path),
            handler: m[1],
            controller: currentClass,
            ref: ref(pendingMapping.line),
          });
          pendingMapping = undefined;
        }
      }

      // Embedded SQL (single-line string literals)
      if (/"[^"]*\b(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE\s+INTO)\b/i.test(t)) {
        const op = /"[^"]*\bSELECT\b/i.test(t) ? "read" : "write";
        const seen = new Set<string>();
        for (const m of t.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([A-Za-z_][\w.$]*)/gi)) {
          const table = m[1];
          if (seen.has(table.toLowerCase())) continue;
          seen.add(table.toLowerCase());
          b.dataAccess.push({
            id: b.id("data"),
            kind: "sql",
            target: table,
            operation: op,
            ref: ref(i),
          });
        }
      }

      // Stored procedure calls via JDBC
      const call =
        /(?:\{\s*call|\bCALL)\s+([\w.]+)/i.exec(t)?.[1] ??
        /withProcedureName\(\s*"([^"]+)"/.exec(t)?.[1];
      if (call) {
        b.dataAccess.push({
          id: b.id("data"),
          kind: "stored-procedure",
          target: call,
          operation: "call",
          ref: ref(i),
        });
      }

      // Messaging producers
      const prod =
        /\b(jms|kafka|rabbit|sqs)Template\s*\.\s*(?:convertAndSend|send|sendAndReceive)\s*\(\s*"([^"]+)"/.exec(
          t,
        );
      if (prod) {
        const tech = prod[1] === "rabbit" ? "rabbitmq" : prod[1];
        b.messaging.push({
          id: b.id("msg"),
          role: "producer",
          technology: tech,
          destination: prod[2],
          ref: ref(i),
        });
      }
    }
  },
};
