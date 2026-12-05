// Load the shared world in a separate document so the lab and explorer own their sessions.
import('./lab').catch((error: unknown) => {
  document.querySelector('#explorer-status')!.textContent = 'The gorge could not load. Reload to try again.';
  console.error(error);
});
