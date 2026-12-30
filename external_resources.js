// Recursos externos recomendados pelo professor.
// São jogos/aplicativos de OUTROS donos: o Lab Kids não hospeda, não copia e não incorpora nada deles.
// Cada recurso tem página-guia própria (texto original do Lab Kids) e botões para o endereço oficial.

const EXTERNAL_RESOURCES = [
  {
    slug: 'serie-arie',
    name: 'Série Brincando com Ariê',
    owner: 'AriêToy',
    ownerSite: 'https://arietoy.com.br',
    icon: '/img/recursos/serie-arie.svg',
    shortDesc: 'Jogos de alfabetização, leitura, cores e raciocínio no portal AriêToy, usados pelo professor nas atividades de sala.',
    level: 'Educação Infantil ao 5º ano',
    subject: 'Língua Portuguesa, Artes e Matemática',
    bncc: ['EI02EF04', 'EI02ET06', 'EF01LP10', 'EF15AR04', 'EF02MA05'],
    mainButtons: [
      { label: 'Brincando com Ariê 1', url: 'https://arietoy.com.br/jogo/brincando-com-arie-1' },
      { label: 'Brincando com Ariê 2', url: 'https://arietoy.com.br/jogo/brincando-com-arie-2' },
      { label: 'Brincando com Ariê 3', url: 'https://arietoy.com.br/jogo/brincando-com-arie-3' },
      { label: 'Ariê Colorir', url: 'https://arietoy.com.br/jogo/arie-colorir' }
    ],
    otherButtons: [
      { label: 'Chapeuzinho e o Enigma', url: 'https://arietoy.com.br/jogo/chapeuzinho-enigma' },
      { label: 'Capitão Alberto e o Faraó', url: 'https://arietoy.com.br/jogo/capitao-alberto-farao' },
      { label: 'Caça-Palavras Temas', url: 'https://arietoy.com.br/jogo/caca-palavras-temas' },
      { label: 'Tabuada: o Chão é Lava', url: 'https://arietoy.com.br/jogo/tabuada-chao-e-lava' },
      { label: 'Portal AriêToy', url: 'https://arietoy.com.br' }
    ],
    objetivo: 'Apoiar a alfabetização e o reforço de leitura, escrita, cores e cálculo com jogos curtos e coloridos, feitos para crianças pequenas. O professor usa a série como atividade de apoio, depois de trabalhar o conteúdo em sala.',
    comoUsar: [
      'Educação Infantil e 1º ano: Ariê 1 e Ariê Colorir para reconhecer letras, sons iniciais e cores, com o professor ao lado da criança.',
      '1º ao 3º ano: Ariê 2 para formar sílabas e palavras, depois conversar sobre as palavras que apareceram.',
      '2º ao 4º ano: Ariê 3 para leitura e sons, e os jogos de caça-palavras e tabuada como reforço em duplas.',
      'No datashow, o professor joga com a turma inteira e cada criança vem ao quadro responder uma rodada.'
    ],
    passoAPasso: [
      'Escolha o jogo no botão abaixo; ele abre o site oficial do AriêToy em uma nova aba.',
      'Combine com a turma o objetivo da rodada (por exemplo: achar três palavras que começam com a mesma letra).',
      'Deixe a criança jogar, intervindo só quando ela pedir ajuda ou travar.',
      'Ao final, peça que ela conte ou desenhe o que aprendeu. Essa conversa vale mais do que a pontuação.'
    ],
    cuidados: [
      'O jogo pertence ao AriêToy e funciona no site deles; regras e disponibilidade podem mudar sem aviso do Lab Kids.',
      'Acompanhe sempre as crianças menores e limite a sessão a 10 ou 15 minutos.',
      'Antes de usar em sala, abra o jogo e teste a internet, o som e o tamanho da tela.'
    ]
  },
  {
    slug: 'akinator',
    name: 'Akinator',
    owner: 'Elokence',
    ownerSite: 'https://pt.akinator.com',
    icon: '/img/recursos/akinator.svg',
    shortDesc: 'Jogo de adivinhação em que o professor e a turma pensam em um personagem e respondem perguntas de sim ou não.',
    level: '2º ao 5º ano',
    subject: 'Raciocínio lógico e Língua Portuguesa',
    bncc: ['EF01MA09', 'EF02MA18', 'EF35LP05'],
    mainButtons: [{ label: 'Abrir o Akinator oficial', url: 'https://pt.akinator.com' }],
    otherButtons: [],
    objetivo: 'Treinar classificação, eliminação de possibilidades e vocabulário descritivo. Para acertar, a turma precisa pensar nas características de um personagem e responder com precisão.',
    comoUsar: [
      'Roda de conversa: a turma escolhe em segredo um personagem de livro ou história trabalhada e todos respondem juntos às perguntas.',
      'Depois da rodada, cada criança escreve três características de outro personagem, e os colegas tentam adivinhar sem usar o aplicativo.',
      'Use para conectar com Língua Portuguesa: pedir que descrevam o personagem com adjetivos.'
    ],
    passoAPasso: [
      'Abra o Akinator pelo botão oficial, em uma nova aba, e leia as perguntas em voz alta.',
      'A turma decide em conjunto a resposta (sim, não, talvez) e justifica a escolha.',
      'Quando o jogo apontar um palpite, confira com a turma se as características combinam.',
      'Encerre pedindo que expliquem como as perguntas ajudaram a eliminar possibilidades.'
    ],
    cuidados: [
      'É um serviço de outro dono, com anúncios próprios. O professor deve conduzir a atividade e escolher personagens adequados à idade.',
      'Não peça dados pessoais das crianças nem permita cadastro; jogue sem criar conta.',
      'Se aparecer qualquer personagem ou anúncio inadequado, feche a aba e escolha outra rodada.'
    ]
  },
  {
    slug: 'gartic',
    name: 'Gartic',
    owner: 'Onrizon',
    ownerSite: 'https://gartic.io',
    icon: '/img/recursos/gartic.svg',
    shortDesc: 'Jogo online de desenhar e adivinhar palavras, usado pelo professor em salas privadas com a turma.',
    level: '3º ao 5º ano, sempre com o professor',
    subject: 'Artes e Língua Portuguesa',
    bncc: ['EF15AR04', 'EF15AR02', 'EF01LP01'],
    mainButtons: [{ label: 'Abrir o Gartic oficial', url: 'https://gartic.io' }],
    otherButtons: [],
    objetivo: 'Trabalhar vocabulário, ortografia e expressão por meio do desenho. A criança precisa transformar uma palavra em imagem, e quem adivinha precisa escrever a resposta corretamente.',
    comoUsar: [
      'Combine uma lista de palavras de um tema da aula (animais, profissões, alimentos) para a turma usar.',
      'Use em grupos pequenos, em um computador ou tablet, com o professor acompanhando a tela.',
      'Depois, peça que cada grupo explique por que escolheu certo desenho para representar a palavra.'
    ],
    passoAPasso: [
      'O professor abre o Gartic pelo botão oficial, em uma nova aba, e cria uma sala privada para a turma.',
      'Compartilha o link da sala somente com a turma, sem divulgar fora da escola.',
      'As crianças jogam usando apelidos combinados, nunca o nome completo.',
      'Ao final, o professor revisa as palavras e comenta a escrita correta.'
    ],
    cuidados: [
      'O Gartic é um jogo online com outras pessoas. Em salas públicas, desconhecidos podem escrever mensagens. Por isso, use SEMPRE sala privada da turma, com o professor presente.',
      'Não deixe as crianças jogarem sozinhas em salas abertas.',
      'O serviço pertence à Onrizon e tem anúncios próprios; o Lab Kids não controla o conteúdo.'
    ]
  },
  {
    slug: 'pou',
    name: 'Pou (aplicativo oficial)',
    owner: 'Zakeh',
    ownerSite: 'https://play.google.com/store/apps/details?id=me.pou.app&hl=pt-br',
    icon: '/img/recursos/pou.svg',
    shortDesc: 'Aplicativo de cuidar de um bichinho virtual, usado como apoio para conversar sobre rotinas, hábitos e responsabilidade.',
    level: 'Educação Infantil ao 3º ano',
    subject: 'Ciências, hábitos e rotinas',
    bncc: ['EI03CG04', 'EI03EO02', 'EF01CI01'],
    mainButtons: [
      { label: 'Google Play (Android)', url: 'https://play.google.com/store/apps/details?id=me.pou.app&hl=pt-br' },
      { label: 'App Store (iPhone e iPad)', url: 'https://apps.apple.com/br/app/pou/id575154654' }
    ],
    otherButtons: [],
    aviso: 'Atenção: o Pou é um aplicativo de outro dono (Zakeh). Ele NÃO funciona dentro do Lab Kids, precisa ser instalado pela loja oficial, tem anúncios e oferece compras dentro do aplicativo. Instale apenas pela Google Play ou pela App Store, nunca por arquivo baixado de outro site.',
    objetivo: 'Usar o cuidado com o bichinho virtual (alimentar, dar banho, deixar dormir) como ponto de partida para conversar sobre hábitos de higiene, alimentação, sono e responsabilidade.',
    comoUsar: [
      'Roda de conversa: o professor mostra o aplicativo e pergunta o que o bichinho precisa, comparando com o que as crianças precisam todos os dias.',
      'Atividade de registro: a criança desenha a própria rotina (acordar, comer, escovar os dentes, dormir) e compara com a do bichinho.',
      'Combine com Ciências: falar sobre alimentos saudáveis e a importância do descanso.'
    ],
    passoAPasso: [
      'Um adulto instala o aplicativo pela loja oficial e desativa compras dentro do aplicativo nas configurações do aparelho.',
      'Apresente o aplicativo à turma em tempo curto, no máximo 10 minutos.',
      'Faça perguntas sobre os cuidados e relacione com a vida da criança.',
      'Feche o aplicativo e continue com o registro no caderno.'
    ],
    cuidados: [
      'Há anúncios e compras dentro do aplicativo. Um adulto deve controlar o aparelho.',
      'Não deixe a criança instalar sozinha nem clicar em anúncios.',
      'O Lab Kids não é afiliado ao Pou nem à Zakeh.'
    ]
  },
  {
    slug: 'tux-math',
    name: 'Tux Math',
    owner: 'Projeto Tux Math',
    ownerSite: 'https://tuxmath.org',
    license: 'GNU GPL',
    icon: '/img/recursos/tux-math.svg',
    shortDesc: 'Jogo de cálculo mental em que a criança resolve operações para vencer desafios, mantido pelo projeto de software livre Tux Math.',
    level: '2º ao 5º ano',
    subject: 'Matemática',
    bncc: ['EF01MA06', 'EF02MA05', 'EF03MA03', 'EF04MA04'],
    mainButtons: [{ label: 'Abrir o site oficial do Tux Math', url: 'https://tuxmath.org' }],
    otherButtons: [],
    alternativaAutoral: {
      label: 'Jogar o Ninja Math (jogo autoral do Lab Kids)',
      url: '/atividades/ninja-math',
      texto: 'Quer treinar a mesma habilidade sem sair do Lab Kids? O Ninja Math é um jogo autoral do Lab Kids que treina a tabuada e o cálculo mental, e abre direto aqui no site.'
    },
    objetivo: 'Desenvolver agilidade no cálculo mental com adição, subtração, multiplicação e divisão. Ao resolver as operações com tempo, a criança automatiza os fatos básicos e ganha confiança para problemas maiores.',
    comoUsar: [
      'Como aquecimento de 10 minutos no início da aula de Matemática, depois de o conteúdo ter sido explicado em sala.',
      'Em duplas no laboratório de informática: uma criança joga e a outra confere as contas no caderno, trocando a cada rodada.',
      'Como reforço para turmas com dificuldade na tabuada, definindo uma operação por semana (por exemplo, só o 6 e o 7).',
      'No fim da atividade, a turma conversa sobre quais contas foram mais difíceis e quais estratégias ajudaram.'
    ],
    passoAPasso: [
      'O professor abre o site oficial do Tux Math pelo botão acima, em uma nova aba, e escolhe a operação e o nível adequados à turma.',
      'Combine a meta da rodada, como acertar dez contas seguidas, sem foco em ganhar dos colegas.',
      'A criança joga e, quando errar, o professor pede que refaça a conta no caderno antes de tentar de novo.',
      'Registre no caderno as contas que deram trabalho e retome em outra aula com material concreto.'
    ],
    cuidados: [
      'O Tux Math é de outro dono (o projeto Tux Math) e funciona no site deles. O Lab Kids não hospeda nem controla esse conteúdo.',
      'O jogo pode exigir instalação ou navegador atualizado; teste antes de levar para a turma.',
      'Evite jogos cronometrados longos com crianças ansiosas com Matemática; priorize o acerto, não a velocidade.',
      'Não crie conta nem informe dados pessoais das crianças.'
    ]
  }
];

// Slugs de rotas antigas -> página-guia
const OLD_ROUTES_TO_GUIDE = {
  'tux-math': 'tux-math',
  'pou-online': 'pou',
  'akinator': 'akinator',
  'gartic': 'gartic',
  'brincando-com-arie-1': 'serie-arie',
  'brincando-com-arie-2': 'serie-arie',
  'brincando-com-arie-3': 'serie-arie',
  'arie-colorir': 'serie-arie',
  'chapeuzinho-enigma': 'serie-arie',
  'capitao-alberto-farao': 'serie-arie',
  'caca-palavras-temas': 'serie-arie',
  'tabuada-chao-e-lava': 'serie-arie'
};

module.exports = { EXTERNAL_RESOURCES, OLD_ROUTES_TO_GUIDE };
