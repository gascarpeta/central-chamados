# Central de Chamados

Aplicação web de operações de TI para abrir chamados, atender a fila e acompanhar escalonamentos entre N1, N2 e N3. A interface usa HTML, CSS e JavaScript. O fluxo de negócio e a persistência ficam em C# com ASP.NET Core e SQLite.

## Executar

Com o SDK do .NET 10, rode na raiz:

```bash
dotnet run --project src/CentralChamados.Web -- --urls http://localhost:8091 --SeedDemo true
```

Abra [localhost:8091](http://localhost:8091). A opção SeedDemo cria três chamados fictícios se o banco estiver vazio. O SQLite é gerado automaticamente em `src/CentralChamados.Web/data/tickets.db`. Use `--DatabasePath <arquivo>` para apontar para outro banco.

## Fluxo

1. Abra um chamado com título, descrição, nível inicial e prioridade.
2. Busque pelo número ou assunto, filtre por nível e status e abra a ficha no painel lateral. A coluna de abertura mostra a data e, para chamados abertos, o tempo desde que entraram na fila atual.
3. Inicie o atendimento. Com o chamado em atendimento, escale para o próximo nível com uma justificativa ou conclua com a solução.
4. Ao escalar, o chamado volta à fila como aberto. Chamados em atendimento podem ser concluídos em N1, N2 ou N3. No N3, não há outro nível para escalonamento. A ficha guarda o histórico de todas as transições.

## Estrutura da solução

- `src/CentralChamados.Domain` define os níveis, estados e transições de negócio.
- `src/CentralChamados.Application` define o contrato da fila, dos comandos e do histórico.
- `src/CentralChamados.Infrastructure` implementa persistência, paginação e concorrência com SQLite. O evento e a atualização são gravados na mesma transação.
- `src/CentralChamados.Web` reúne endpoints, composição das dependências e interface web.

O projeto é uma demo local com um único modo de acesso. Os níveis classificam os chamados. Uma implantação para equipes deve adicionar autenticação e permissões; múltiplas réplicas também precisam de um banco compartilhado.

## Verificação

Com o SDK .NET 10 e Node.js 22+, suba uma instância isolada da aplicação para o teste. Use um caminho de banco novo em vez do banco que você usa no dia a dia.

```bash
dotnet run --project src/CentralChamados.Web -- --urls http://localhost:8093 --DatabasePath /caminho/absoluto/central-test.db
```

Em outro terminal, rode `APP_URL=http://localhost:8093 node --test tests/smoke.mjs` no Bash. No PowerShell, defina `$env:APP_URL = 'http://localhost:8093'` e rode `node --test tests/smoke.mjs`. O GitHub Actions roda o teste com um SQLite temporário.
