// 门槛用的平常闲话，不是任何人的记忆。两批合起来认版本，改一句就重算。
import crypto from 'node:crypto'

const zh = [
  '早啊', '今天好困', '我先去洗个澡', '外面好像要下雨了', '刚吃完饭，有点撑', '你在干嘛呢', '哈哈哈哈笑死我了', '等我一下，接个电话', '好无聊啊', '今天风好大',
  '我回来了', '晚安，明天见', '刚才差点睡着', '电梯又坏了，爬了八楼', '楼下在放烟花', '我把杯子打翻了', '好想放假', '今天过得还行吧', '刚刚看到一只很胖的鸽子', '太阳终于出来了',
  '快递到了，我下去拿', '有点饿，又懒得动', '你说得对', '算了，不想了', '我刚把地拖完', '公交车上好挤', '隔壁又在装修', '今天的云很好看', '刚跑完步，腿软', '手好冷',
  '突然不知道要说什么', '我去倒杯水', '头发又该剪了', '今天没什么特别的事', '我刚坐下来', '这首歌好好听', '灯泡闪了一下', '窗户忘关了，地上有点湿', '中午随便吃了点', '周末终于到了',
  '我有点走神', '刚才说到哪了', '今天起晚了', '路上堵得一动不动', '我把袜子穿反了', '好安静啊', '下班了下班了', '刚买了根冰棍', '嗯，我在听', '有点冷，加了件衣服',
  '笔又没水了', '今天话有点少，别介意', '路边的花开了', '我躺下了', '肩膀好酸', '刚才那阵雷吓我一跳', '好久没这么早起了', '这会儿不忙', '手机快没电了', '我在等人',
  '今天排队排了好久', '想喝点热的', '刚整理完桌子，舒服多了', '随便聊聊吧', '我打了个喷嚏', '外面有人在吵架', '鞋带又松了', '我在发呆', '晚饭还没想好吃什么', '今天笑了好几次',
  '好像有点感冒', '楼道的灯坏了', '刚把衣服晾出去', '天黑得真早', '有点紧张，不知道为什么', '我在路上了', '今天运气不错', '刚才做了个怪梦', '你吃了吗', '这周过得好快',
  '椅子咯吱咯吱响', '我换了个姿势躺着', '刚洗完头，还没干', '今天一个人吃的饭', '好多蚊子', '我先忙一会儿', '水烧开了', '刚才那只猫跑掉了', '眼睛有点干', '没事，就是想说说话',
  '今天走了一万多步', '门口有人按铃', '我把闹钟关了又睡过去了', '好想吃点甜的', '刚才风把门吹上了', '今天心情一般', '书看了两页就看不进去了', '我把垃圾扔了', '雨停了', '那我先去睡了'
]

const en = [
  'Morning.', 'I am so sleepy today.', 'I am going to take a quick shower.', 'It looks like rain outside.', 'I just ate and feel too full.', 'What are you up to?', 'That made me laugh out loud.', 'Hang on, I need to take this call.', 'I am bored.', 'It is really windy today.',
  'I am back.', 'Good night, see you later.', 'I nearly dozed off just now.', 'The elevator is broken again, so I took the stairs.', 'Someone is setting off fireworks downstairs.', 'I knocked over my cup.', 'I could use a day off.', 'Today has been okay, I guess.', 'I just saw a very round pigeon.', 'The sun finally came out.',
  'My package arrived; I will go pick it up.', 'I am hungry but too lazy to move.', 'You are right.', 'Never mind, I will stop thinking about it.', 'I just finished mopping the floor.', 'The bus is packed.', 'The neighbors are renovating again.', 'The clouds look lovely today.', 'I just went for a run and my legs feel weak.', 'My hands are cold.',
  'I suddenly do not know what to say.', 'I am getting a glass of water.', 'I need another haircut.', 'Nothing special happened today.', 'I just sat down.', 'I really like this song.', 'The light flickered for a second.', 'I left the window open and the floor got wet.', 'I just had something simple for lunch.', 'The weekend is finally here.',
  'I zoned out for a moment.', 'Where were we?', 'I got up late today.', 'Traffic is barely moving.', 'I put my socks on the wrong feet.', 'It is so quiet.', 'Work is over, finally.', 'I just bought an ice pop.', 'Yes, I am listening.', 'It got chilly, so I put on another layer.',
  'My pen ran out again.', 'I am a little quiet today, but nothing is wrong.', 'The flowers by the road have opened.', 'I am lying down.', 'My shoulders are sore.', 'That thunder startled me.', 'I have not been up this early in ages.', 'I am not busy right now.', 'My phone is almost out of battery.', 'I am waiting for someone.',
  'I stood in line for a long time.', 'I want something warm to drink.', 'I just tidied my desk and it feels much better.', 'We can just chat about nothing.', 'I just sneezed.', 'People are arguing outside.', 'My shoelace came loose again.', 'I am daydreaming.', 'I have not decided what to eat for dinner.', 'I have laughed several times today.',
  'The air feels a little damp.', 'The hallway light is out.', 'I just hung up the laundry.', 'It gets dark so early.', 'I feel nervous and do not know why.', 'I am on my way.', 'Luck is on my side today.', 'I had a strange dream just now.', 'Have you eaten?', 'This week went by so quickly.',
  'The chair keeps creaking.', 'I shifted into a more comfortable position.', 'I just washed my hair and it is still wet.', 'I ate alone today.', 'There are so many mosquitoes.', 'I am going to do some work for a while.', 'The kettle is boiling.', 'That cat ran off just now.', 'My eyes feel dry.', 'Nothing is wrong; I just wanted to talk.',
  'I walked quite a lot today.', 'Someone rang the doorbell.', 'I turned off the alarm and fell back asleep.', 'I want something sweet.', 'The wind just blew the door shut.', 'I feel fairly ordinary today.', 'I read two pages and could not keep going.', 'I took out the trash.', 'The rain has stopped.', 'I am going to sleep now.'
]

export const SMALL_TALK = Object.freeze({ zh: Object.freeze(zh), en: Object.freeze(en) })
export const SMALL_TALK_LINES = Object.freeze([...zh, ...en])
export const SMALL_TALK_BATCH = crypto.createHash('sha256').update(JSON.stringify(SMALL_TALK_LINES), 'utf8').digest('hex').slice(0, 16)
