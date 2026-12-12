/**
 * Computes cosine similarity between two numeric vectors.
 * Returns 0 safely if either vector has zero magnitude.
 */
export function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length !== vecB.length || vecA.length === 0) {
    return 0;
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < vecA.length; i += 1) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }

  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Deterministic token-hashed bag-of-words embeddings for zero-cost offline tests.
 * Shared tokens produce positive cosine similarity without any external model download.
 */
export function createMockEmbeddings({ dims = 64 } = {}) {
  function hashToken(token) {
    let h = 2166136261;
    for (let i = 0; i < token.length; i += 1) {
      h ^= token.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return Math.abs(h) % dims;
  }

  function embedOne(text) {
    const vec = new Array(dims).fill(0);
    const tokens = String(text ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9+.#\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    for (const token of tokens) {
      vec[hashToken(token)] += 1;
    }

    const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
    return norm === 0 ? vec : vec.map((v) => v / norm);
  }

  return {
    provider: "mock",
    async embedTexts(texts) {
      return texts.map(embedOne);
    },
  };
}

/**
 * Local free open-source embeddings via @huggingface/transformers (ONNX Runtime).
 * Caches the loaded pipeline after first initialization.
 */
export function createLocalEmbeddings({ model = "Xenova/all-MiniLM-L6-v2" } = {}) {
  let extractorPromise = null;

  async function getExtractor() {
    if (!extractorPromise) {
      extractorPromise = import("@huggingface/transformers").then(({ pipeline }) =>
        pipeline("feature-extraction", model)
      );
    }
    return extractorPromise;
  }

  return {
    provider: "local",
    model,
    async embedTexts(texts) {
      if (!texts.length) return [];
      const extractor = await getExtractor();
      const output = await extractor(texts, { pooling: "mean", normalize: true });
      return output.tolist();
    },
  };
}

/**
 * Factory selecting local HuggingFace embeddings or deterministic mock embeddings.
 */
export function createEmbeddingsClient({ provider = "local", model = "Xenova/all-MiniLM-L6-v2" } = {}) {
  return provider === "mock"
    ? createMockEmbeddings()
    : createLocalEmbeddings({ model });
}

/**
 * Flattens experience and project bullets from master_profile into retrievable RAG chunks.
 */
export function flattenProfileBullets(profile) {
  const items = [];

  for (const exp of profile.experience ?? []) {
    for (const b of exp.bullets) {
      items.push({
        id: b.id,
        kind: "experience",
        parentId: exp.id,
        parentTitle: `${exp.title} at ${exp.company}`,
        text: b.text,
        skills: b.skills ?? [],
        metrics: b.metrics ?? [],
      });
    }
  }

  for (const proj of profile.projects ?? []) {
    for (const b of proj.bullets) {
      items.push({
        id: b.id,
        kind: "project",
        parentId: proj.id,
        parentTitle: proj.name,
        text: b.text,
        skills: b.skills ?? [],
        metrics: b.metrics ?? [],
      });
    }
  }

  return items;
}

/**
 * RAG retrieval: ranks profile bullets against a target job description using cosine similarity.
 */
export async function retrieveTopProfileItems({
  queryText,
  profile,
  embeddingsClient,
  topK = 6,
}) {
  const bullets = flattenProfileBullets(profile);
  if (bullets.length === 0) return [];

  const texts = [
    queryText,
    ...bullets.map((b) => `${b.parentTitle}: ${b.text} (${b.skills.join(", ")})`),
  ];

  const vectors = await embeddingsClient.embedTexts(texts);
  const queryVec = vectors[0];

  return bullets
    .map((bullet, idx) => ({
      ...bullet,
      similarity: cosineSimilarity(queryVec, vectors[idx + 1]),
    }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, topK);
}
