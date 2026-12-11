# App de Alimentação — o que falta (sandbox)

Tudo aqui está só no ramo `sandbox`. Nada foi aplicado no app em uso, no banco nem nas funções.

## Já feito no sandbox (código pronto, não publicado)

- **Lista ao vivo:** quando um dos dois marca ou adiciona um item, a lista atualiza no outro celular. Só funciona depois de rodar o item 1 do `06-proximas-etapas.sql`.
- **Itens frequentes:** os itens já usados aparecem como atalhos ("+ Café", "+ Papel higiênico") para voltar à lista com um toque.
- **Esconder oferta:** um × em cada cartão some com uma leitura errada ou uma oferta sem interesse. A escolha fica guardada neste celular.
- **Computador:** a tela fica mais larga e as ofertas ocupam mais colunas.

## Dores que os apps conhecidos resolvem (e o que adotar)

| App | O que faz bem | O que levar para cá |
|---|---|---|
| AnyList | Lista compartilhada ao vivo, ordenada pelos corredores | Lista ao vivo (feito) e ordem da lista por seção do mercado |
| Bring! / Listonic | Adicionar com um toque e itens frequentes | Atalhos de frequentes (feito) e itens fixos |
| Mealime / Recime / Mealbird | Cardápio que gera a lista sozinho | Cardápio de marmitas → lista com as quantidades somadas |
| KitchenPal | Despensa e validade | Despensa com mínimo e alerta de validade, com baixa pela nota |
| Paprika | Receitas escaladas pelas porções | Receita × porções = ingredientes |

Diferenciais que nenhum deles tem e este app já tem: os encartes de Curitiba lidos sozinhos, a comparação com o que vocês já pagaram e a indicação do mercado.

## Próximas etapas, em ordem

1. **Lista, versão 2.**
   - Quantidade no item ("2 kg carne").
   - Agrupar pelos corredores do mercado: hortifruti, açougue, frios, mercearia, limpeza.
   - Itens fixos de higiene e limpeza que voltam sozinhos.
   - Ao ler a nota, marcar como comprado o que estava na lista.
2. **Ir a 1 ou 2 mercados.**
   - Pede o tempo de ida e o tempo na loja de cada mercado (`minutos_ida`, `minutos_na_loja`).
   - Recomenda o 2º mercado só quando a economia estimada compensa o tempo a mais.
   - O valor por hora de vocês é configurável e vem com um padrão.
3. **Cardápio de marmitas.**
   - Receitas com porções, das quais cerca de 25 marmitas para 7 dias.
   - O app soma os ingredientes, desconta o que já tem na despensa e manda o resto para a lista.
   - Sugere receitas com as carnes em oferta naquela semana.
   - Avisa se não cabe no freezer de 67 L (estimativa de cerca de 0,6 L por marmita).
4. **Despensa e freezer.**
   - A nota fiscal dá entrada sozinha; a baixa é feita pelo cardápio ou com um toque.
   - Os itens abaixo do mínimo vão para a lista.
   - Avisa o que está perto de vencer.
   - Guarda as marmitas prontas com a data em que foram feitas.
5. **Gastos.** Total por mês, por mercado e por categoria, a partir das notas, e quanto as ofertas economizaram.
6. **Acabamentos.**
   - Corrigir uma oferta pelo cartão.
   - Mostrar a foto do produto também nos encartes manuais (guardar as páginas no Storage por 15 dias).
   - Avisar quando a cota do Gemini acabar.
   - Rodar a busca de ofertas uma vez por dia, de madrugada, num horário agendado.

## Como testar o sandbox

```
git switch sandbox
python3 -m http.server 8000   # abrir http://localhost:8000
```

O endereço `localhost:8000` já está liberado nas funções.
