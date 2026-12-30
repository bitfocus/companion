import { createFileRoute } from '@tanstack/react-router'

// Rendered by the parent route, which reads what follows /buttons/ itself (see Buttons/ButtonsUrl.ts), so the
// grid and editor stay mounted as it changes
export const Route = createFileRoute('/_app/buttons/$')({})
