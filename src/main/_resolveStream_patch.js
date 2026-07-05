  ipcMain.handle("sc:resolveStream", async (_, { streamUrl, clientId }) => {
    // GUARD: streamUrl vide = piste sans audio (Spotify importée)
    if (!streamUrl || !streamUrl.startsWith("http")) {
      throw new Error("Cette piste n'a pas de source audio disponible.");
    }
    const json = await netGet(`${streamUrl}?client_id=${clientId}`);
    return JSON.parse(json).url ?? null;
  });