module.exports = async function seed(db) {
  const run = (sql, params = []) => new Promise((resolve, reject) => {
    db.run(sql, params, function (error) {
      if (error) reject(error); else resolve({ id: this.lastID, changes: this.changes });
    });
  });

  const semesters = [
    ["Semester 1", "completed", "Foundation semester; C and core academic basics."],
    ["Semester 2", "current", "Programming, OOP, DSA and web/database fundamentals."],
    ["Semester 3", "pending", "Advanced foundations in Java, DBMS, OS and networks."],
    ["Semester 4", "pending", "Algorithms, software engineering and full-stack development."],
    ["Semester 5", "pending", "AI, ML, data science and competitive preparation."],
    ["Semester 6", "pending", "Deep learning, mobile development, DevOps and cloud."],
    ["Semester 7", "pending", "System design, cybersecurity, blockchain and placement prep."],
    ["Semester 8", "pending", "Final project and industry/placement preparation."]
  ];
  const semesterIds = [];
  for (let i = 0; i < semesters.length; i++) {
    const result = await run("INSERT INTO semesters(number,name,status,description) VALUES(?,?,?,?)",
      [i + 1, semesters[i][0], semesters[i][1], semesters[i][2]]);
    semesterIds.push(result.id);
  }

  const subjectsBySemester = [
    ["C Programming", "Programming fundamentals and problem solving with C.", "Beginner", ["Introduction to C","Structure of C","Variables","Data Types","Operators","Conditional Statements","Loops","Arrays","Strings","Functions","Recursion","Pointers","Structures","Unions","Dynamic Memory Allocation","File Handling"]],
    ["Computer Fundamentals", "Core concepts of computers and information technology.", "Beginner", ["Computer generations","Hardware","Software","Number systems","Operating systems","Data representation"]],
    ["Basic Mathematics", "Mathematics foundations for computing.", "Beginner", ["Matrices","Sets","Relations","Functions","Logic","Probability basics"]],
    ["Introduction to Computer Science", "Overview of computing disciplines and problem solving.", "Beginner", ["History of computing","Computational thinking","Algorithms","Data representation","Career paths"]],
    ["Basic Problem Solving", "Develop systematic approaches to algorithmic problems.", "Beginner", ["Problem decomposition","Flowcharts","Pseudocode","Debugging","Pattern recognition"]],
    ["Communication Skills", "Professional communication and presentation basics.", "Beginner", ["Listening","Reading","Writing","Speaking","Presentation skills"]],
  ];

  for (let i = 0; i < subjectsBySemester.length; i++) {
    const [name, description, difficulty, topics] = subjectsBySemester[i];
    const result = await run("INSERT INTO subjects(semester_id,name,description,difficulty,category) VALUES(?,?,?,?,?)",
      [semesterIds[0], name, description, difficulty, "Core"]);
    for (let j = 0; j < topics.length; j++) {
      await run("INSERT INTO topics(subject_id,title,description,level,sort_order,status) VALUES(?,?,?,?,?,?)",
        [result.id, topics[j], `Study the fundamentals of ${topics[j]} with examples and practice exercises.`, "Beginner", j + 1, "not_started"]);
    }
  }

  const semesterSubjects = [
    [],
    [["C Programming Revision","Revise C fundamentals and debugging.", "Intermediate",["Review syntax","Pointers","Memory management","File handling","C mini project"]],
     ["C++ Programming","Object-oriented programming in C++.", "Intermediate",["Introduction to C++","Variables and Data Types","Input and Output","Operators","Conditional Statements","Loops","Functions","Function Overloading","Arrays","Pointers","References","Classes and Objects","Constructors","Destructors","Encapsulation","Inheritance","Polymorphism","Abstraction","Virtual Functions","Templates","Exception Handling","STL","File Handling","Mini Projects"]],
     ["Object-Oriented Programming","Principles and practical software design.", "Intermediate",["Classes","Objects","Encapsulation","Inheritance","Polymorphism","Abstraction","Interfaces","UML basics","Design principles"]],
     ["Data Structures and Algorithms","Core structures and algorithmic techniques.", "Intermediate",["Time Complexity","Space Complexity","Arrays","Strings","Linked Lists","Stack","Queue","Recursion","Searching","Sorting","Hashing","Trees","Binary Trees","Binary Search Trees","Heaps","Graphs","Greedy Algorithms","Backtracking","Dynamic Programming","Advanced Graph Algorithms"]],
     ["HTML","Semantic structure and web accessibility.", "Beginner",["HTML introduction","Document structure","Text elements","Links","Images","Tables","Forms","Semantic HTML","Accessibility","HTML projects"]],
     ["CSS","Styling, layout and responsive design.", "Beginner",["CSS syntax","Selectors","Box model","Flexbox","Grid","Typography","Pseudo classes","Animations","Media queries","Responsive projects"]],
     ["JavaScript","Programming for browser and server applications.", "Intermediate",["Variables","Data types","Functions","Objects","Arrays","DOM","Events","Promises","Async/Await","Fetch API","Modules","Mini projects"]],
     ["SQL","Relational database querying and design.", "Beginner",["SELECT","WHERE","Joins","Aggregations","Subqueries","Indexes","Constraints","Views","Transactions","SQL practice"]],
     ["Database Fundamentals","Database concepts and relational modeling.", "Beginner",["Data models","ER diagrams","Normalization","Keys","Schema design","Transactions","Backup basics"]],
     ["Git and GitHub","Version control and collaborative development.", "Beginner",["Git installation","Repository","Commits","Branches","Merge","Rebase","Remote repositories","Pull requests","GitHub Pages"]],
     ["Linux Fundamentals","Command-line and operating system basics.", "Beginner",["Linux filesystem","Shell commands","Permissions","Processes","Packages","Environment variables","Bash basics"]],
     ["Basic Computer Networks","Foundations of networking and the internet.", "Beginner",["Network types","OSI model","TCP/IP","IP addressing","Protocols","Routing","DNS","HTTP"]],
     ["Problem Solving","Competitive and interview problem-solving skills.", "Beginner",["Brute force","Greedy basics","Binary search","Two pointers","Sliding window","Recursion","Debugging","Mock contests"]]],
    [["Advanced Data Structures","Data structures for complex applications.","Advanced",["Balanced trees","Tries","Graphs","Disjoint set","Segment trees","Suffix structures"]],
     ["Java Programming","Core Java development.","Intermediate",["Java syntax","OOP","Collections","Exception handling","Multithreading","JDBC","Mini project"]],
     ["Advanced OOP","Advanced object-oriented design.","Advanced",["SOLID","UML","Design patterns","Interfaces","Composition","Dependency injection"]],
     ["DBMS","Database management systems.","Intermediate",["Architecture","SQL","Transactions","Concurrency","Recovery","Indexing","Query optimization"]],
     ["Operating Systems","OS concepts and internals.","Intermediate",["Processes","Threads","CPU scheduling","Memory management","Virtual memory","File systems","Deadlocks"]],
     ["Computer Networks","Network protocols and architecture.","Intermediate",["Protocol layers","Switching","Routing","TCP","UDP","IPv6","Security","Network simulation"]],
     ["Python Programming","Python fundamentals and practical scripting.","Beginner",["Syntax","Data types","Collections","Functions","OOP","Modules","File handling","Libraries","Python project"]],
     ["Advanced JavaScript","Modern browser and language features.","Advanced",["ES modules","Closures","Prototypes","Asynchronous patterns","Tooling","Testing","Performance"]],
     ["Discrete Mathematics","Mathematical foundations for computing.","Intermediate",["Logic","Proofs","Sets","Relations","Functions","Combinatorics","Graphs","Boolean algebra"]],
     ["Responsive Web Development","Adaptive web interfaces and accessibility.","Intermediate",["Media queries","Mobile-first design","Flexbox","Grid","Images","Forms","Accessibility","Testing"]]],
    [["Design and Analysis of Algorithms","Algorithm analysis and design.","Advanced",["Complexity analysis","Divide and conquer","Dynamic programming","Greedy","Graph algorithms","NP-completeness"]],
     ["Software Engineering","Engineering scalable software systems.","Intermediate",["SDLC","Requirements","Agile","Architecture","Documentation","Testing","Maintenance"]],
     ["Computer Organization and Architecture","How computers execute programs.","Intermediate",["Digital logic","CPU","Instruction sets","Pipelining","Memory hierarchy","I/O","Cache"]],
     ["React.js","Component-based web application development.","Intermediate",["Components","Props","State","Hooks","Routing","Context","Data fetching","Testing","Project"]],
     ["Node.js","Server-side JavaScript runtime.","Intermediate",["Event loop","Modules","File system","Streams","HTTP","Packages","Environment variables","Project"]],
     ["Express.js","Web APIs with Express.","Intermediate",["Routing","Middleware","Controllers","Validation","Authentication","Error handling","Testing"]],
     ["MongoDB","Document database development.","Intermediate",["Documents","Collections","CRUD","Mongoose","Indexing","Aggregation","Transactions","Project"]],
     ["REST APIs","RESTful API design and integration.","Intermediate",["Resources","HTTP methods","Status codes","JSON","Pagination","Versioning","Security","Documentation"]],
     ["Full Stack Development","End-to-end application development.","Advanced",["Frontend","Backend","Database","Authentication","Deployment","DevOps","Capstone"]],
     ["Advanced SQL","Complex querying and optimization.","Advanced",["Window functions","CTEs","Stored procedures","Triggers","Transactions","Optimization","Partitioning"]],
     ["Software Testing","Testing strategies and automation.","Intermediate",["Unit testing","Integration testing","E2E testing","TDD","Mocks","Coverage","CI"]]],
    [["Artificial Intelligence","AI concepts and intelligent systems.","Advanced",["Search","Knowledge representation","Logic","Expert systems","Planning","Ethics"]],
     ["Machine Learning","Predictive modeling and evaluation.","Advanced",["Regression","Classification","Clustering","Feature engineering","Evaluation","Overfitting","ML project"]],
     ["Data Science","Data analysis and storytelling.","Advanced",["Data collection","Cleaning","EDA","Visualization","Statistics","Reporting","Project"]],
     ["Advanced DSA","Competition-level problem solving.","Advanced",["Advanced graphs","DP","Segment trees","Advanced strings","Heaps","Monotonic structures"]],
     ["Competitive Programming","Efficient contest problem solving.","Advanced",["Contest strategies","Time complexity","Bitsets","Binary search","DP optimization","Practice"]],
     ["Cloud Computing","Cloud services and architectures.","Intermediate",["IaaS","PaaS","SaaS","Virtual machines","Storage","Networking","Serverless","Security"]],
     ["Cybersecurity Fundamentals","Security concepts and defensive practices.","Intermediate",["CIA triad","Threat modeling","Malware","Authentication","Encryption","Network security","OWASP"]],
     ["Docker","Containerizing applications.","Intermediate",["Containers","Images","Dockerfile","Volumes","Networks","Compose","Registry","Deployment"]],
     ["Advanced Database Systems","High-performance database systems.","Advanced",["Query optimization","Distributed databases","NoSQL","Replication","Sharding","Data warehousing"]],
     ["Probability and Statistics","Statistical reasoning for computing.","Intermediate",["Probability","Distributions","Estimation","Hypothesis testing","Regression","Sampling"]]],
    [["Deep Learning","Neural networks and training.","Advanced",["Neural networks","CNN","RNN","Transformers","Training","Regularization","Project"]],
     ["Generative AI Fundamentals","Generative models and AI applications.","Advanced",["Generative modeling","LLMs","Prompting","RAG","Fine-tuning","Safety","Ethics"]],
     ["Flutter and Dart","Cross-platform mobile development.","Intermediate",["Introduction to Flutter","Dart Installation","Dart Variables","Data Types","Functions","OOP in Dart","Flutter Installation","Flutter Project Structure","Widgets","StatelessWidget","StatefulWidget","Container","Row and Column","ListView","GridView","Navigation","Forms and Validation","State Management","Provider","Riverpod","API Integration","Firebase Integration","SQLite Integration","Authentication","Notifications","App Deployment"]],
     ["Mobile App Development","Design and engineering for mobile platforms.","Intermediate",["Mobile UX","Architecture","Networking","Storage","Notifications","Testing","Distribution"]],
     ["Android Development","Native Android application development.","Intermediate",["Android Studio","Activities","Fragments","Jetpack","Room","Networking","Permissions","Release"]],
     ["DevOps","Build, release and operations practices.","Advanced",["CI/CD","Infrastructure","Monitoring","Logging","Containers","Automation","Incident response"]],
     ["AWS or Azure","Cloud platform engineering.","Advanced",["Compute","Storage","Databases","Networking","IAM","Serverless","Monitoring","Deployment"]],
     ["System Design Fundamentals","Design scalable distributed systems.","Advanced",["Requirements","Load balancing","Caching","Queues","Databases","APIs","Reliability","Case studies"]],
     ["Advanced Software Testing","Specialized testing and quality engineering.","Advanced",["Property testing","Load testing","Security testing","Accessibility","Chaos testing","Test strategy"]],
     ["API Security","Securing APIs and services.","Advanced",["OAuth","JWT","Rate limiting","Input validation","CORS","API gateways","OWASP API Top 10"]]],
    [["Advanced System Design","Large-scale distributed architecture.","Advanced",["Microservices","Event-driven architecture","Consistency","Partitioning","Observability","Trade-offs","Case studies"]],
     ["Advanced Cybersecurity","Defense and offensive security concepts.","Advanced",["Threat hunting","Forensics","Incident response","Penetration testing","Hardening","Governance"]],
     ["Ethical Hacking Fundamentals","Authorized vulnerability assessment.","Advanced",["Reconnaissance","Scanning","Exploitation","Post-exploitation","Reporting","Legal boundaries"]],
     ["Blockchain Fundamentals","Blockchain concepts and smart contracts.","Intermediate",["Distributed ledger","Consensus","Cryptography","Smart contracts","DApps","Security","Use cases"]],
     ["Advanced Cloud Computing","Enterprise cloud architecture.","Advanced",["Multi-cloud","Hybrid cloud","Cost optimization","Disaster recovery","Compliance","Automation"]],
     ["Large Language Models","Building applications with LLMs.","Advanced",["Transformers","Tokenization","Embeddings","Prompting","RAG","Fine-tuning","Evaluation","Safety"]],
     ["Internship Preparation","Prepare for professional internships.","Intermediate",["Resume","LinkedIn","Projects","Applications","Communication","Interview practice"]],
     ["Major Project Development","Plan and build a substantial project.","Advanced",["Requirements","Architecture","Implementation","Documentation","Testing","Demo","Deployment"]],
     ["Technical Interview Preparation","Prepare for coding and system interviews.","Advanced",["DSA","System design","OOP","DBMS","OS","Networks","Behavioral questions"]]],
    [["Final Year Project","Complete an industry-quality capstone project.","Advanced",["Proposal","Requirements","Architecture","Implementation","Testing","Documentation","Presentation"]],
     ["Advanced DSA Revision","Final comprehensive DSA practice.","Advanced",["All core structures","Advanced algorithms","Timed practice","Mock contests","Weak topic review"]],
     ["Placement Preparation","End-to-end placement planning.","Advanced",["Applications","Aptitude","Coding","Core subjects","Mock interviews","Offer preparation"]],
     ["Aptitude and Reasoning","Quantitative and logical reasoning.","Intermediate",["Quantitative aptitude","Logical reasoning","Verbal ability","Time management","Mock tests"]],
     ["Resume Building","Create an effective technical resume.","Intermediate",["Resume structure","Projects","Skills","Experience","Achievements","Formatting"]],
     ["GitHub Portfolio","Present projects and contributions professionally.","Intermediate",["Profile","README","Pinned projects","Contribution graph","Documentation","Open source"]],
     ["Mock Interviews","Practice realistic interview scenarios.","Advanced",["Coding rounds","Technical questions","System design","HR questions","Feedback","Iteration"]],
     ["Technical Interview Practice","Strengthen interview knowledge.","Advanced",["DSA rounds","Core concepts","Projects","Communication","Problem explanation","Review"]],
     ["Industry-Level Project Development","Build production-ready software.","Advanced",["Architecture","Security","Testing","CI/CD","Monitoring","Documentation","Deployment"]],
     ["Career Preparation","Plan long-term career growth.","Intermediate",["Career paths","Networking","Personal goals","Negotiation","Continuous learning","Portfolio review"]]]
  ];

  for (let semesterIndex = 1; semesterIndex < semesterSubjects.length; semesterIndex++) {
    for (const [name, description, difficulty, topics] of semesterSubjects[semesterIndex]) {
      const result = await run("INSERT INTO subjects(semester_id,name,description,difficulty,category) VALUES(?,?,?,?,?)",
        [semesterIds[semesterIndex], name, description, difficulty, "Roadmap"]);
      for (let j = 0; j < topics.length; j++) {
        await run("INSERT INTO topics(subject_id,title,description,level,sort_order,status) VALUES(?,?,?,?,?,?)",
          [result.id, topics[j], `Study ${topics[j]} with concepts, examples and hands-on practice.`, difficulty, j + 1, "not_started"]);
      }
    }
  }

  const languages = [
    ["C","Systems Programming Languages","General-purpose procedural language for foundations and systems."],
    ["C++","Systems Programming Languages","High-performance language supporting procedural and object-oriented programming."],
    ["Java","General Purpose Languages","Portable object-oriented language for enterprise and Android applications."],
    ["Python","General Purpose Languages","Versatile language for web, automation, data science and AI."],
    ["JavaScript","Web Development Languages","The core scripting language of interactive web applications."],
    ["TypeScript","Web Development Languages","JavaScript with static typing and modern tooling."],
    ["C#","General Purpose Languages","Modern .NET language for desktop, web and game development."],
    ["Go","Systems Programming Languages","Fast, concurrent language for cloud services and infrastructure."],
    ["Rust","Systems Programming Languages","Safe systems language focused on performance and reliability."],
    ["PHP","Web Development Languages","Server-side language widely used in web applications."],
    ["Ruby","Web Development Languages","Expressive scripting language popular in web development."],
    ["Kotlin","Mobile Development Languages","Modern JVM and Android language."],
    ["Swift","Mobile Development Languages","Apple platform language for iOS and macOS."],
    ["Dart","Mobile Development Languages","Client-optimized language used by Flutter."],
    ["R","Data Science Languages","Language and environment for statistical computing."],
    ["MATLAB","Data Science Languages","Numerical computing and scientific visualization environment."],
    ["Scala","General Purpose Languages","JVM language combining object-oriented and functional paradigms."],
    ["Perl","Scripting Languages","Text processing and automation language."],
    ["Lua","Scripting Languages","Lightweight embeddable scripting language."],
    ["Julia","Data Science Languages","High-performance language for numerical and scientific computing."],
    ["Assembly Language","Systems Programming Languages","Low-level symbolic representation of machine instructions."],
    ["SQL","Database Query Languages","Declarative language for relational database operations."],
    ["Solidity","General Purpose Languages","Smart contract language for EVM-compatible blockchains."],
    ["Bash","Scripting Languages","Shell scripting language for Linux automation."],
    ["PowerShell","Scripting Languages","Task automation and configuration language for Microsoft systems."],
    ["Haskell","Functional Programming Languages","Pure functional language with strong static typing."],
    ["Elixir","Functional Programming Languages","Concurrent functional language built on the BEAM VM."],
    ["Clojure","Functional Programming Languages","Dynamic Lisp language for the JVM."],
    ["Objective-C","Mobile Development Languages","Apple platform language with dynamic object-oriented features."],
    ["Visual Basic","General Purpose Languages","Easy-to-read .NET language for Windows and rapid development."],
    ["Fortran","Systems Programming Languages","Numerical and scientific programming language."],
    ["COBOL","General Purpose Languages","Business data processing language used in legacy systems."],
    ["Zig","Systems Programming Languages","Low-level language with explicit control and no hidden behavior."],
    ["OCaml","Functional Programming Languages","Multi-paradigm language with a strong type system."]
  ];
  for (let i = 0; i < languages.length; i++) {
    const [name, category, introduction] = languages[i];
    const result = await run("INSERT INTO languages(name,category,introduction,sort_order) VALUES(?,?,?,?)",[name,category,introduction,i+1]);
    const topics = [
      ["Introduction and setup","Learn the language purpose, installation and first program.","Beginner"],
      ["Syntax and variables","Master syntax, variables and basic data types.","Beginner"],
      ["Control flow","Use conditions and loops to control execution.","Beginner"],
      ["Functions","Create reusable and organized program units.","Beginner"],
      ["Collections and data structures","Work with common built-in data structures.","Intermediate"],
      ["Object-oriented or functional concepts","Apply the paradigm and design concepts supported by the language.","Intermediate"],
      ["Error handling","Validate inputs and handle failures safely.","Intermediate"],
      ["Testing and debugging","Write tests and diagnose defects.","Intermediate"],
      ["Advanced language features","Explore performance, concurrency or metaprogramming features.","Advanced"],
      ["Capstone project","Apply the language in a complete practical project.","Advanced"]
    ];
    for (let j = 0; j < topics.length; j++) {
      await run("INSERT INTO topics(language_id,title,description,level,sort_order,status) VALUES(?,?,?,?,?,?)",
        [result.id, topics[j][0], topics[j][1], topics[j][2], j+1, "not_started"]);
    }
  }

  const frameworks = [
    ["Web Development",["React.js","Next.js","Angular","Vue.js","Node.js","Express.js","Django","Flask","FastAPI","Spring Boot","ASP.NET Core","Laravel","Ruby on Rails","Bootstrap","Tailwind CSS","jQuery"]],
    ["Mobile Development",["Flutter","React Native","Android Development","Jetpack Compose","SwiftUI","Ionic",".NET MAUI"]],
    ["Databases",["MySQL","PostgreSQL","MongoDB","SQLite","Redis","Firebase","Oracle Database"]],
    ["Cloud and DevOps",["AWS","Microsoft Azure","Google Cloud","Docker","Kubernetes","Jenkins","GitHub Actions","Linux","Terraform"]],
    ["AI and Data Science",["NumPy","Pandas","Matplotlib","Scikit-learn","TensorFlow","PyTorch","Keras","OpenCV","Hugging Face"]],
    ["Cybersecurity",["Networking Fundamentals","Kali Linux","Wireshark","Nmap","OWASP","Burp Suite","Cryptography","Web Security"]]
  ];
  let sort = 1;
  for (const [category, names] of frameworks) {
    for (const name of names) {
      const result = await run("INSERT INTO frameworks(name,category,introduction,sort_order) VALUES(?,?,?,?)",
        [name, category, `Learn ${name} through official concepts, hands-on projects and documentation.`, sort++]);
      const topics = [
        ["Introduction and installation","Understand the purpose and set up the development environment.","Beginner"],
        ["Core concepts","Learn the fundamental architecture and terminology.","Beginner"],
        ["First project","Build a small application using the primary workflow.","Beginner"],
        ["Configuration","Manage configuration and environment settings.","Intermediate"],
        ["Integration","Connect the technology with databases, APIs or supporting tools.","Intermediate"],
        ["Testing","Apply testing and debugging practices.","Intermediate"],
        ["Production patterns","Apply security, performance and deployment patterns.","Advanced"],
        ["Capstone project","Build a complete project demonstrating practical proficiency.","Advanced"]
      ];
      for (let j=0;j<topics.length;j++) {
        await run("INSERT INTO topics(framework_id,title,description,level,sort_order,status) VALUES(?,?,?,?,?,?)",
          [result.id,topics[j][0],topics[j][1],topics[j][2],j+1,"not_started"]);
      }
    }
  }

  await run("INSERT INTO study_tasks(title,subject_id,target_date,estimated_minutes,status) VALUES(?,?,?,?,?)",
    ["Review today's learning material", semesterIds[1] ? null : null, new Date().toISOString().slice(0,10), 60, "pending"]);
  await run("INSERT INTO practice_questions(title,category,difficulty,question,solved) VALUES(?,?,?,?,?)",
    ["Reverse an array","DSA","Easy","Reverse an array using an optimal approach.",0]);
  await run("INSERT INTO settings(key,value) VALUES('seeded_v1','1')");
  await run("INSERT OR REPLACE INTO settings(key,value) VALUES('theme','light')");
  await run("INSERT OR REPLACE INTO settings(key,value) VALUES('current_semester','2')");
  await run("INSERT OR REPLACE INTO settings(key,value) VALUES('daily_study_target','120')");
  await run("INSERT OR REPLACE INTO settings(key,value) VALUES('weekly_study_target','600')");
};
