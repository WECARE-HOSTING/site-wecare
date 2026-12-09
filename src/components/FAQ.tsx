"use client";

import Link from "next/link";

type Faq = { q: string; a: string; link?: { href: string; label: string } };

const faqs: Faq[] = [
  {
    q: "Como a taxa é calculada? É sobre o bruto ou sobre o líquido?",
    a: "É um percentual sobre o valor das reservas, antes da taxa da plataforma: 20% na Gestão 360 e 15% na Gestão Online. Um exemplo com R$ 5.000 em reservas no mês: cerca de R$ 900 ficam com a plataforma, R$ 1.000 são a administração (20%) e R$ 117,90 o seguro. O repasse fica perto de 60% do que o hóspede pagou, antes de limpeza, enxoval, amenities e das contas do imóvel. Preferimos mostrar a conta inteira antes do contrato a deixar surpresa para depois.",
  },
  {
    q: "Quanto custa para começar? A taxa de adesão é mensal?",
    a: "Não é mensal. A taxa de adesão é paga uma vez só, em até 6× sem juros no cartão, e só é cobrada depois do contrato assinado. Cobre as fotos profissionais, duas visitas ao imóvel (checklist de entrada e produção das fotos) e a limpeza inicial, e não se repete na renovação. O valor é definido na avaliação do imóvel. O apartamento precisa estar mobiliado e equipado: a lista de itens vem junto com a proposta, e o enxoval pode ser alugado.",
  },
  {
    q: "Além da taxa, quais custos eu tenho todo mês?",
    a: "O seguro EasyCover é obrigatório em todo imóvel: R$ 117,90 por mês, descontado do repasse, com ou sem reserva. Ele protege os bens do imóvel; não é garantia de receita. A Pagadoria (condomínio, água, energia, IPTU e internet pagos por nós) é opcional, por R$ 99 por mês. Limpeza, enxoval e amenities dependem do tamanho e da capacidade do imóvel e vêm detalhados na proposta, antes de você assinar qualquer coisa.",
  },
  {
    q: "Quanto o meu imóvel vai render?",
    a: "Ninguém sério consegue prometer um número, e a WeCare não promete. O resultado depende do imóvel, do prédio, da época do ano e do mercado. O que fazemos é uma estimativa conservadora, com a conta do que sobra depois de todos os custos. Se o repasse estimado não cobrir o que você precisa, é melhor não seguir, e nós dizemos isso.",
    link: { href: "/avalie", label: "Fazer a avaliação do seu imóvel" },
  },
  {
    q: "Tem fidelidade ou multa para sair?",
    a: "Não. O contrato não tem fidelidade nem multa de saída: você encerra quando quiser, avisando com 30 dias de antecedência. As reservas já confirmadas nesse período são honradas normalmente.",
    link: { href: "/blog/gestao-airbnb-sem-fidelidade", label: "Ver como funciona a saída, na prática" },
  },
  {
    q: "Como e quando eu recebo?",
    a: "No Dia do Repasse, dia 15 do mês seguinte, com o extrato das reservas e de tudo o que foi descontado. Você acompanha o mês em tempo real no Relatório WeCare.",
  },
  {
    q: "O que muda entre a Gestão 360 e a Gestão Online?",
    a: "Nas duas, a WeCare cuida do anúncio, da precificação dinâmica, do atendimento 24/7 ao hóspede, da curadoria e da gestão de reservas. Na Gestão 360 (20%), a operação no imóvel também é nossa: check-in, limpeza, manutenção e enxoval. Na Gestão Online (15%), a parte de campo fica com você ou com uma equipe da sua confiança, coordenada por nós. A diferença de percentual paga exatamente essa operação no imóvel.",
  },
  {
    q: "Moro longe. Quem resolve uma emergência no apartamento?",
    a: "Na Gestão 360, a WeCare. O atendimento ao hóspede é humano e funciona 24 horas, e a equipe resolve no local o que for preciso. Você não precisa ir ao imóvel para nada do dia a dia. Na Gestão Online, o atendimento continua conosco, e o campo é com a sua equipe local.",
  },
  {
    q: "Como vocês escolhem os hóspedes? E se alguém causar um dano?",
    a: "Há duas camadas de proteção. Antes da reserva, verificamos cada hóspede, analisamos o risco e recusamos quem tem histórico negativo. Depois, o seguro EasyCover, obrigatório em todo contrato, cobre danos ao imóvel e aos seus objetos.",
  },
  {
    q: "Como eu sei se o meu condomínio permite locação por temporada?",
    a: "Leia a convenção e o regimento interno e pergunte à administradora se já houve assembleia sobre o tema. Se o condomínio proíbe, a WeCare não segue. Se tem regras, como mínimo de noites ou cadastro prévio do hóspede, operamos dentro delas.",
  },
  {
    q: "Posso usar meu imóvel quando quiser?",
    a: "Sempre. Você bloqueia as datas que quiser, sem taxa. O imóvel é seu: a operação se encaixa na sua vida, e não o contrário.",
  },
  {
    q: "Meu apartamento ainda não está pronto. Já posso falar com vocês?",
    a: "Pode, e é a melhor hora. Conte quando ele fica pronto: enviamos a lista do que ter no apartamento para a temporada e voltamos a falar perto da data, sem pressa para assinar nada antes disso.",
  },
  {
    q: "Meu imóvel se qualifica?",
    a: "Avaliamos sem compromisso, e recusamos quando não faz sentido. Só entra o imóvel que tem condição de render melhor em temporada do que em outra modalidade. Não seguimos quando o condomínio proíbe, quando o imóvel está fora da região que atendemos ou quando o que você procura é uma renda fixa garantida todo mês: aí o aluguel tradicional serve melhor.",
  },
];

const ChevronIcon = () => (
  <svg
    className="faq-chevron"
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="var(--gold-700)"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    style={{ flexShrink: 0 }}
  >
    <path d="M6 9l6 6 6-6" />
  </svg>
);

export default function FAQ() {
  return (
    <section id="faq" style={{ background: "var(--surface-page-alt)", padding: "clamp(80px, 9vw, 120px) 0" }}>
      <div className="wc-container" style={{ maxWidth: 920 }}>
        <div data-reveal="" style={{ maxWidth: 620, marginBottom: 48 }}>
          <div className="wc-eyebrow">
            <span className="wc-label" style={{ color: "var(--gold-700)" }}>Perguntas frequentes</span>
          </div>
          <h2 style={{ fontFamily: "var(--font-serif)", fontWeight: 500, fontSize: "clamp(2rem, 1.5rem + 1.8vw, 2.8rem)", lineHeight: 1.16, letterSpacing: "-0.01em", color: "var(--text-strong)", margin: 0 }}>
            Tudo o que você precisa{" "}
            <span style={{ fontStyle: "italic", color: "var(--navy-700)" }}>saber.</span>
          </h2>
        </div>

        <div data-reveal="">
          {faqs.map((faq, i) => (
            <details
              key={faq.q}
              style={{ borderTop: "1px solid var(--line-soft)", ...(i === faqs.length - 1 ? { borderBottom: "1px solid var(--line-soft)" } : {}) }}
            >
              <summary style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 24, padding: "26px 0" }}>
                <span style={{ fontFamily: "var(--font-serif)", fontWeight: 500, fontSize: "1.25rem", color: "var(--text-strong)" }}>{faq.q}</span>
                <ChevronIcon />
              </summary>
              <p style={{ margin: 0, padding: "0 0 26px", fontSize: "1rem", lineHeight: 1.7, color: "var(--text-body)", maxWidth: "64ch" }}>
                {faq.a}
                {faq.link && (
                  <>
                    {" "}
                    <Link href={faq.link.href} className="wc-link-gold">
                      {faq.link.label}
                    </Link>
                  </>
                )}
              </p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
