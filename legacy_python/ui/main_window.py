from PyQt5.QtWidgets import QLabel, QMainWindow, QVBoxLayout, QWidget


class MainWindow(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("AUDHAT")
        self.resize(800, 600)

        central = QWidget()
        layout = QVBoxLayout()
        layout.addWidget(QLabel("AUDHAT - Auditory Attention Enhancement Training for ADHD-PI"))
        central.setLayout(layout)
        self.setCentralWidget(central)
