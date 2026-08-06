export default async function MockPaymentPage({
  params,
}: {
  params: Promise<{ reference: string }>;
}) {
  const { reference } = await params;
  return (
    <main className="public-proposal">
      <article className="panel">
        <p className="eyebrow">Ambiente de demonstração</p>
        <h1>Cobrança mock</h1>
        <p>
          Esta cobrança não movimenta dinheiro. Um usuário interno deve usar
          “Confirmar pagamento mock” no painel para simular o webhook.
        </p>
        <p className="muted">Referência: {reference}</p>
      </article>
    </main>
  );
}
