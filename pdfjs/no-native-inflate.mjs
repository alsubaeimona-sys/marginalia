// Chrome's built-in unzipper logs a scary error on slightly damaged PDFs. Turning it off makes pdf.js use its own, which copes.
self.DecompressionStream = undefined;
