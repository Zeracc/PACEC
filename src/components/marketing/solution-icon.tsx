export function SolutionIcon({ service }: { service: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      width="48"
      height="48"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {service === 'sites-profissionais' ? (
        <>
          <rect x="5" y="8" width="38" height="30" rx="4" />
          <path d="M5 16h38M11 12h1m4 0h1M12 23h11m-11 6h7" />
          <rect x="29" y="22" width="8" height="10" rx="1" />
        </>
      ) : service === 'automacao-comercial' ? (
        <>
          <path d="M28 27H15l-8 7V12a4 4 0 0 1 4-4h23a4 4 0 0 1 4 4v10M14 16h16m-16 5h9" />
          <circle cx="33" cy="33" r="10" />
          <path d="M33 27v6l4 3" />
        </>
      ) : service === 'sistemas-internos' ? (
        <>
          <rect x="7" y="7" width="14" height="14" rx="3" />
          <rect x="27" y="7" width="14" height="14" rx="3" />
          <rect x="7" y="27" width="14" height="14" rx="3" />
          <path d="M34 27v14m-7-7h14" />
        </>
      ) : (
        <>
          <rect x="9" y="14" width="30" height="25" rx="7" />
          <path d="M24 14V7m-5 0h10M4 23v8m40-8v8M19 32h10" />
          <circle cx="18" cy="24" r="2" />
          <circle cx="30" cy="24" r="2" />
        </>
      )}
    </svg>
  );
}
